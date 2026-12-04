-- A snapshot and its order mapping are written by the authenticated SAE bridge.
-- A delivery is not a complete snapshot until all sources have been checked.
INSERT INTO integration (id, "jsonschema")
VALUES ('sae',
  '{"type":"object","properties":{"maxAgeSeconds":{"type":"integer","minimum":1,"maximum":86400}}}'::json)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS "serviceSaeSnapshot" (
  "id" text NOT NULL DEFAULT id('ssa'),
  "companyId" text NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "capturedAt" timestamptz NOT NULL,
  "receivedAt" timestamptz NOT NULL DEFAULT now(),
  "complete" boolean NOT NULL DEFAULT false,
  "createdBy" text NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY ("id", "companyId"),
  UNIQUE ("companyId")
);
CREATE INDEX IF NOT EXISTS "serviceSaeSnapshot_createdBy_idx" ON "serviceSaeSnapshot" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceSaeSnapshot_updatedBy_idx" ON "serviceSaeSnapshot" ("updatedBy");
ALTER TABLE "serviceSaeSnapshot" ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS "salesOrder_sae_id_companyId_key" ON "salesOrder" ("id", "companyId");

CREATE TABLE IF NOT EXISTS "serviceSaeOrderMapping" (
  "id" text NOT NULL DEFAULT id('sam'),
  "companyId" text NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "salesOrderId" text NOT NULL,
  "folio" text NOT NULL CHECK ("folio" <> '' AND "folio" = btrim("folio")),
  "orderType" text NOT NULL CHECK ("orderType" IN ('unico', 'produccion', 'base', 'other')),
  "productionComplete" boolean NOT NULL,
  "cancelled" boolean NOT NULL,
  "openRequestIds" uuid[] NOT NULL DEFAULT '{}',
  "capturedAt" timestamptz NOT NULL,
  "createdBy" text NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("salesOrderId", "companyId") REFERENCES "salesOrder"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("companyId", "salesOrderId"),
  UNIQUE ("companyId", "folio")
);
CREATE INDEX IF NOT EXISTS "serviceSaeOrderMapping_salesOrderId_idx" ON "serviceSaeOrderMapping" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "serviceSaeOrderMapping_createdBy_idx" ON "serviceSaeOrderMapping" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceSaeOrderMapping_updatedBy_idx" ON "serviceSaeOrderMapping" ("updatedBy");
ALTER TABLE "serviceSaeOrderMapping" ENABLE ROW LEVEL SECURITY;

-- The service role is the only writer. The caller verifies the delivery's HMAC
-- and company before invoking this function. A failed delivery invalidates an
-- older snapshot, but a delayed delivery cannot invalidate a newer one.
CREATE OR REPLACE FUNCTION service_sae_apply_snapshot(
  p_company_id text, p_captured_at timestamptz, p_complete boolean, p_orders jsonb
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_current timestamptz;
  v_count integer;
  v_distinct_orders integer;
  v_distinct_folios integer;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'service_sae_apply_snapshot is service role only' USING ERRCODE = '42501';
  END IF;
  IF p_company_id IS NULL OR p_captured_at IS NULL OR p_complete IS NULL
     OR p_captured_at > clock_timestamp()
     OR jsonb_typeof(p_orders) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid SAE snapshot' USING ERRCODE = '22023';
  END IF;

  -- Serialize deliveries per tenant. Orders are locked before the snapshot,
  -- the same order used by the visit guard, to avoid order/snapshot deadlocks.
  PERFORM pg_advisory_xact_lock(hashtextextended('service-sae:' || p_company_id, 0));
  IF p_complete THEN
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_orders) AS x(value)
      WHERE jsonb_typeof(value) IS DISTINCT FROM 'object'
         OR jsonb_typeof(value->'salesOrderId') IS DISTINCT FROM 'string'
         OR jsonb_typeof(value->'folio') IS DISTINCT FROM 'string'
         OR jsonb_typeof(value->'orderType') IS DISTINCT FROM 'string'
         OR jsonb_typeof(value->'productionComplete') IS DISTINCT FROM 'boolean'
         OR jsonb_typeof(value->'cancelled') IS DISTINCT FROM 'boolean'
         OR jsonb_typeof(value->'openRequestIds') IS DISTINCT FROM 'array'
         OR btrim(value->>'salesOrderId') = ''
         OR btrim(value->>'folio') = ''
         OR value->>'folio' <> btrim(value->>'folio')
         OR value->>'orderType' NOT IN ('unico', 'produccion', 'base', 'other')
    ) THEN
      RAISE EXCEPTION 'Incomplete SAE order' USING ERRCODE = '22023';
    END IF;
    IF EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_orders) AS x(value),
        LATERAL jsonb_array_elements(value->'openRequestIds') AS r(request_id)
      WHERE jsonb_typeof(request_id) IS DISTINCT FROM 'string'
        OR (request_id #>> '{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    ) THEN
      RAISE EXCEPTION 'Invalid SAE request identity' USING ERRCODE = '22023';
    END IF;
    SELECT count(*), count(DISTINCT value->>'salesOrderId'), count(DISTINCT value->>'folio')
      INTO v_count, v_distinct_orders, v_distinct_folios FROM jsonb_array_elements(p_orders) AS x(value);
    IF v_count <> v_distinct_orders OR v_count <> v_distinct_folios THEN
      RAISE EXCEPTION 'Ambiguous SAE order mapping' USING ERRCODE = '22023';
    END IF;
    PERFORM s.id FROM "salesOrder" s
      WHERE s."companyId" = p_company_id
        AND s.id IN (SELECT value->>'salesOrderId' FROM jsonb_array_elements(p_orders) AS x(value))
      ORDER BY s.id FOR UPDATE;
    IF (SELECT count(*) FROM "salesOrder" s WHERE s."companyId" = p_company_id
        AND s.id IN (SELECT value->>'salesOrderId' FROM jsonb_array_elements(p_orders) AS x(value))) <> v_count THEN
      RAISE EXCEPTION 'SAE order is not in the company' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT "capturedAt" INTO v_current FROM "serviceSaeSnapshot"
    WHERE "companyId" = p_company_id FOR UPDATE;
  IF v_current IS NOT NULL AND p_captured_at <= v_current THEN RETURN false; END IF;
  INSERT INTO "serviceSaeSnapshot" ("companyId", "capturedAt", "complete")
    VALUES (p_company_id, p_captured_at, p_complete)
    ON CONFLICT ("companyId") DO UPDATE SET "capturedAt" = excluded."capturedAt",
      "receivedAt" = now(), "complete" = excluded."complete", "updatedAt" = now();
  IF NOT p_complete THEN RETURN true; END IF;

  -- A signed feed may update only an independently reconciled mapping; signing
  -- data does not prove that an arbitrary Carbon order is the SAE document.
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(p_orders) AS x("salesOrderId" text, folio text)
    LEFT JOIN "serviceSaeOrderMapping" m ON m."companyId" = p_company_id
      AND m."salesOrderId" = x."salesOrderId" AND m.folio = x.folio
    WHERE m.id IS NULL
  ) THEN
    RAISE EXCEPTION 'SAE order mapping not reconciled' USING ERRCODE = '22023';
  END IF;
  UPDATE "serviceSaeOrderMapping" m SET
    "orderType" = x."orderType", "productionComplete" = x."productionComplete",
    cancelled = x.cancelled,
    "openRequestIds" = ARRAY(SELECT r.value::uuid FROM jsonb_array_elements_text(x."openRequestIds") AS r(value)),
    "capturedAt" = p_captured_at, "updatedAt" = now()
    FROM jsonb_to_recordset(p_orders) AS x("salesOrderId" text, folio text, "orderType" text, "productionComplete" boolean, cancelled boolean, "openRequestIds" jsonb)
    WHERE m."companyId" = p_company_id AND m."salesOrderId" = x."salesOrderId" AND m.folio = x.folio;
  RETURN true;
END;
$$;

-- One authoritative set-based predicate for both the queue and visit writes.
-- A NULL order asks whether the company snapshot itself is available.
CREATE OR REPLACE FUNCTION service_sae_eligibility_bulk(p_company_id text, p_order_ids text[])
RETURNS TABLE(order_id text, state text) LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_metadata json;
  v_complete boolean;
  v_captured timestamptz;
  v_age integer;
BEGIN
  SELECT metadata INTO v_metadata FROM "companyIntegration"
    WHERE "companyId" = p_company_id AND id = 'sae' AND active FOR SHARE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT i, 'carbon'::text FROM unnest(p_order_ids) AS wanted(i); RETURN;
  END IF;
  IF v_metadata->>'maxAgeSeconds' IS NULL THEN
    v_age := 900;
  ELSIF v_metadata->>'maxAgeSeconds' ~ '^[0-9]{1,5}$' THEN
    v_age := (v_metadata->>'maxAgeSeconds')::integer;
    IF v_age NOT BETWEEN 1 AND 86400 THEN v_age := NULL; END IF;
  ELSE
    v_age := NULL;
  END IF;
  SELECT "complete", "capturedAt" INTO v_complete, v_captured
    FROM "serviceSaeSnapshot" WHERE "companyId" = p_company_id FOR SHARE;
  IF NOT FOUND OR v_age IS NULL OR NOT v_complete OR v_captured > clock_timestamp()
     OR v_captured <= clock_timestamp() - make_interval(secs => v_age) THEN
    RETURN QUERY SELECT i, 'unknown'::text FROM unnest(p_order_ids) AS wanted(i); RETURN;
  END IF;
  RETURN QUERY
    SELECT wanted.i,
      CASE
        WHEN wanted.i IS NULL THEN 'ready'
        WHEN m.id IS NULL OR m."capturedAt" <> v_captured THEN 'unknown'
        WHEN m."orderType" NOT IN ('unico', 'produccion') OR NOT m."productionComplete" OR m.cancelled THEN 'ineligible'
        WHEN EXISTS (
          SELECT 1 FROM unnest(m."openRequestIds") AS source(external_id)
          LEFT JOIN "serviceVisitLegacyRequest" rm ON rm."companyId" = p_company_id AND rm."externalRequestId" = source.external_id
          LEFT JOIN "serviceVisitRequest" r ON r.id = rm."requestId" AND r."companyId" = rm."companyId"
          LEFT JOIN "serviceVisitType" t ON t.id = r."visitTypeId" AND t."companyId" = r."companyId"
          WHERE r.id IS NULL OR r."salesOrderId" IS DISTINCT FROM wanted.i
            OR r."requestType" <> 'initial' OR t.kind <> 'Installation'
        ) THEN 'unknown'
        WHEN EXISTS (
          SELECT 1 FROM unnest(m."openRequestIds") AS source(external_id)
          JOIN "serviceVisitLegacyRequest" rm ON rm."companyId" = p_company_id AND rm."externalRequestId" = source.external_id
          JOIN "serviceVisitRequest" r ON r.id = rm."requestId" AND r."companyId" = rm."companyId"
          WHERE r.status <> 'converted'
        ) OR EXISTS (
          SELECT 1 FROM "serviceVisitRequest" r
          JOIN "serviceVisitType" t ON t.id = r."visitTypeId" AND t."companyId" = r."companyId"
          WHERE r."companyId" = p_company_id AND r."salesOrderId" = wanted.i
            AND r."requestType" = 'initial' AND t.kind = 'Installation'
            AND r.status IN ('submitted', 'under_review', 'accepted')
        ) THEN 'ineligible'
        ELSE 'eligible'
      END::text
    FROM unnest(p_order_ids) AS wanted(i)
    LEFT JOIN "serviceSaeOrderMapping" m ON m."companyId" = p_company_id AND m."salesOrderId" = wanted.i;
END;
$$;
REVOKE ALL ON FUNCTION service_sae_eligibility_bulk(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION service_sae_eligibility_bulk(text, text[]) TO service_role;

CREATE OR REPLACE FUNCTION service_sae_eligibility(p_company_id text, p_order_id text)
RETURNS text LANGUAGE sql SET search_path = public AS $$
  SELECT state FROM service_sae_eligibility_bulk(p_company_id, ARRAY[p_order_id]);
$$;
REVOKE ALL ON FUNCTION service_sae_eligibility(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION service_sae_eligibility(text, text) TO service_role;

CREATE OR REPLACE FUNCTION service_sae_snapshot_state(p_company_id text)
RETURNS text LANGUAGE sql SET search_path = public AS $$
  SELECT state FROM service_sae_eligibility_bulk(p_company_id, ARRAY[NULL]::text[]);
$$;
REVOKE ALL ON FUNCTION service_sae_snapshot_state(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION service_sae_snapshot_state(text) TO service_role;

-- Forked from 20261202150130_service-visits.sql; keep its visit invariants.
CREATE OR REPLACE FUNCTION service_visit_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_kind "serviceVisitKind";
  v_order "salesOrder"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" IN ('Completed', 'Cancelled', 'Not Done') THEN
      RAISE EXCEPTION 'VISIT_CLOSED: a closed visit does not change' USING ERRCODE = '23514';
    END IF;
    IF NEW."status" <> OLD."status" AND NOT (CASE OLD."status"
        WHEN 'Pending' THEN NEW."status" IN ('Scheduled', 'Cancelled')
        WHEN 'Scheduled' THEN NEW."status" IN ('In Progress', 'Not Done', 'Cancelled')
        WHEN 'In Progress' THEN NEW."status" IN ('To Validate', 'Not Done')
        WHEN 'To Validate' THEN NEW."status" IN ('Completed', 'In Progress')
        ELSE FALSE END) THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: a visit does not go from % to %', OLD."status", NEW."status" USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."status" <> 'Pending' THEN
    RAISE EXCEPTION 'VISIT_STARTS_PENDING: a visit is scheduled before it moves' USING ERRCODE = '23514';
  END IF;

  SELECT "kind" INTO v_kind FROM "serviceVisitType"
   WHERE "id" = NEW."visitTypeId" AND "companyId" = NEW."companyId";

  IF NEW."salesOrderId" IS NOT NULL THEN
    -- The order's lock makes the two checks below hold under concurrency.
    SELECT * INTO v_order FROM "salesOrder"
     WHERE "id" = NEW."salesOrderId" AND "companyId" = NEW."companyId" FOR UPDATE;
    IF NOT FOUND OR v_order."customerId" <> NEW."customerId" THEN
      RAISE EXCEPTION 'VISIT_OTHER_CUSTOMER: the order is not of this customer' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "customer" c WHERE c."id" = NEW."customerId" AND c."companyId" = NEW."companyId")
     OR (NEW."customerLocationId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "customerLocation" l WHERE l."id" = NEW."customerLocationId" AND l."customerId" = NEW."customerId"))
     OR (NEW."customerContactId" IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM "customerContact" c WHERE c."id" = NEW."customerContactId" AND c."customerId" = NEW."customerId")) THEN
    RAISE EXCEPTION 'VISIT_OTHER_CUSTOMER: the site or the contact is not of this customer' USING ERRCODE = '23514';
  END IF;

  IF v_kind = 'Installation' AND NEW."salesOrderId" IS NOT NULL
     AND NEW."status" NOT IN ('Cancelled', 'Not Done')
     AND (TG_OP = 'INSERT' OR NEW."salesOrderId" IS DISTINCT FROM OLD."salesOrderId"
          OR NEW."visitTypeId" <> OLD."visitTypeId"
          OR (OLD."status" = 'Pending' AND NEW."status" = 'Scheduled')) THEN
    CASE service_sae_eligibility(NEW."companyId", NEW."salesOrderId")
      WHEN 'unknown' THEN
        RAISE EXCEPTION 'VISIT_SAE_UNKNOWN: the SAE snapshot is missing, incomplete or expired' USING ERRCODE = '23514';
      WHEN 'ineligible' THEN
        RAISE EXCEPTION 'VISIT_ORDER_NOT_READY: the SAE order is not ready to install' USING ERRCODE = '23514';
      WHEN 'carbon' THEN
        IF v_order."status" <> 'Ready' OR v_order."customFields"->>'tipo' = 'base' THEN
          RAISE EXCEPTION 'VISIT_ORDER_NOT_READY: the order is not ready to install' USING ERRCODE = '23514';
        END IF;
      WHEN 'eligible' THEN
        IF v_order."status" = 'Cancelled' THEN
          RAISE EXCEPTION 'VISIT_ORDER_NOT_READY: the order was cancelled' USING ERRCODE = '23514';
        END IF;
      ELSE
        RAISE EXCEPTION 'VISIT_SAE_UNKNOWN: SAE eligibility is unavailable' USING ERRCODE = '23514';
    END CASE;
    IF EXISTS (
      SELECT 1 FROM "serviceVisit" s JOIN "serviceVisitType" t ON t."id" = s."visitTypeId" AND t."companyId" = s."companyId"
       WHERE s."companyId" = NEW."companyId" AND s."salesOrderId" = NEW."salesOrderId" AND s."id" <> NEW."id"
         AND t."kind" = 'Measurement' AND s."status" NOT IN ('Completed', 'Cancelled', 'Not Done')) THEN
      RAISE EXCEPTION 'VISIT_MEASUREMENT_OPEN: the order has an open measurement' USING ERRCODE = '23514';
    END IF;
    -- A change replaces its own visit, so that one does not count.
    IF EXISTS (
      SELECT 1 FROM "serviceVisit" s JOIN "serviceVisitType" t ON t."id" = s."visitTypeId" AND t."companyId" = s."companyId"
       WHERE s."companyId" = NEW."companyId" AND s."salesOrderId" = NEW."salesOrderId" AND s."id" <> NEW."id"
         AND s."id" IS DISTINCT FROM NEW."rescheduledFromId"
         AND t."kind" = 'Installation' AND s."status" NOT IN ('Cancelled', 'Not Done')) THEN
      RAISE EXCEPTION 'VISIT_INSTALLATION_OPEN: the order already has an installation' USING ERRCODE = '23514';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;

  IF NEW."status" = 'Completed' AND OLD."status" = 'To Validate' THEN
    IF NEW."validatedBy" IS NULL THEN
      RAISE EXCEPTION 'VISIT_NOT_VALIDATED: a visit closes with who validated it' USING ERRCODE = '23514';
    END IF;
    IF v_kind IN ('Measurement', 'Installation') AND NOT EXISTS (
      SELECT 1 FROM "serviceVisitPiece" p
       WHERE p."serviceVisitId" = NEW."id" AND p."companyId" = NEW."companyId") THEN
      RAISE EXCEPTION 'VISIT_WITHOUT_PIECES: a measurement or an installation closes with its pieces' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (
      SELECT 1 FROM "crew" c JOIN "membership" m ON m."groupId" = c."groupId"
       WHERE c."id" = NEW."crewId" AND c."companyId" = NEW."companyId"
         AND m."memberUserId" = NEW."validatedBy") THEN
      RAISE EXCEPTION 'VISIT_OWN_CREW: nobody validates the visit of their own crew' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
