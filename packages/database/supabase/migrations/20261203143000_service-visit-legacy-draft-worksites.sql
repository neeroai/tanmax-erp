-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Unresolved worksites have a durable public identity, separate from Carbon's
-- resolved customerLocation. The request, identity and link must be inserted
-- by one transaction; this migration does not expose or populate the bridge.
-- Before enabling GET/options/POST: (1) reconcile existing resolved and draft
-- UUIDs into the guarded company namespace, refusing historical collisions;
-- (2) create draft, request and link atomically on POST; (3) write resolution
-- and request transition atomically; (4) project original or resolved UUIDs,
-- full legacy fields and requester scope on GET; (5) have options/POST resolve
-- the same durable identities. Existing source requests, worksites, files,
-- single-writer cutover and authenticated E2E must also be reconciled.
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitRequest_id_company_customer_key"
  ON "serviceVisitRequest" ("id", "companyId", "customerId");
CREATE UNIQUE INDEX IF NOT EXISTS "customerLocation_id_company_customer_key"
  ON "customerLocation" ("id", "companyId", "customerId");
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitLegacyLocation_id_scope_target_key"
  ON "serviceVisitLegacyLocation" ("id", "companyId", "customerId", "customerLocationId");

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyDraftWorksite" (
  "id" TEXT NOT NULL DEFAULT id('svldw'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  -- The importer must supply the historical UUID; new Carbon drafts must
  -- allocate theirs inside the same transaction as the request and link.
  "externalId" UUID NOT NULL,
  "origin" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("id", "companyId", "customerId"),
  UNIQUE ("companyId", "externalId"),
  CHECK ("origin" IN ('legacy', 'carbon')),
  CHECK (jsonb_typeof("snapshot") = 'object' AND "snapshot" <> '{}'::jsonb)
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyDraftWorksite_customer_idx"
  ON "serviceVisitLegacyDraftWorksite" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyDraftWorksite_companyId_idx"
  ON "serviceVisitLegacyDraftWorksite" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyDraftWorksite_createdBy_idx"
  ON "serviceVisitLegacyDraftWorksite" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyDraftWorksite_updatedBy_idx"
  ON "serviceVisitLegacyDraftWorksite" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyDraftWorksite" ENABLE ROW LEVEL SECURITY;

-- A legacy UUID identifies either a draft or an existing resolved worksite in
-- the same company, never both. Both writers use the same ordered xact locks,
-- including the old key on an update, so concurrent moves cannot bypass the
-- cross-table check. Replica-mode restore suppresses triggers and must run a
-- separate post-load collision check before accepting traffic.
CREATE OR REPLACE FUNCTION public.service_visit_worksite_uuid_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE lock_key TEXT;
BEGIN
  FOR lock_key IN
    SELECT DISTINCT key FROM (VALUES
      (jsonb_build_array(NEW."companyId", NEW."externalId")::text),
      (CASE WHEN TG_OP = 'UPDATE' THEN jsonb_build_array(OLD."companyId", OLD."externalId")::text END)
    ) keys(key) WHERE key IS NOT NULL ORDER BY key
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('visit-worksite:' || lock_key, 0));
  END LOOP;
  IF TG_TABLE_NAME = 'serviceVisitLegacyDraftWorksite' AND EXISTS (
    SELECT 1 FROM "serviceVisitLegacyLocation" l
    WHERE l."companyId" = NEW."companyId" AND l."externalId" = NEW."externalId"
  ) OR TG_TABLE_NAME = 'serviceVisitLegacyLocation' AND EXISTS (
    SELECT 1 FROM "serviceVisitLegacyDraftWorksite" d
    WHERE d."companyId" = NEW."companyId" AND d."externalId" = NEW."externalId"
  ) THEN
    RAISE EXCEPTION 'VISIT_WORKSITE_UUID_CONFLICT' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS worksite_uuid_guard ON "serviceVisitLegacyDraftWorksite";
CREATE TRIGGER worksite_uuid_guard BEFORE INSERT OR UPDATE OF "companyId", "externalId"
  ON "serviceVisitLegacyDraftWorksite" FOR EACH ROW EXECUTE FUNCTION public.service_visit_worksite_uuid_guard();
DROP TRIGGER IF EXISTS worksite_uuid_guard ON "serviceVisitLegacyLocation";
CREATE TRIGGER worksite_uuid_guard BEFORE INSERT OR UPDATE OF "companyId", "externalId"
  ON "serviceVisitLegacyLocation" FOR EACH ROW EXECUTE FUNCTION public.service_visit_worksite_uuid_guard();

-- A draft may have several requests; a request has exactly one original draft.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyRequestWorksite" (
  "id" TEXT NOT NULL DEFAULT id('svlrw'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "draftWorksiteId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestId", "companyId", "customerId")
    REFERENCES "serviceVisitRequest"("id", "companyId", "customerId") ON DELETE RESTRICT,
  FOREIGN KEY ("draftWorksiteId", "companyId", "customerId")
    REFERENCES "serviceVisitLegacyDraftWorksite"("id", "companyId", "customerId") ON DELETE RESTRICT,
  UNIQUE ("requestId", "companyId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestWorksite_draft_idx"
  ON "serviceVisitLegacyRequestWorksite" ("draftWorksiteId", "companyId", "customerId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestWorksite_companyId_idx"
  ON "serviceVisitLegacyRequestWorksite" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestWorksite_request_idx"
  ON "serviceVisitLegacyRequestWorksite" ("requestId", "companyId", "customerId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestWorksite_createdBy_idx"
  ON "serviceVisitLegacyRequestWorksite" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestWorksite_updatedBy_idx"
  ON "serviceVisitLegacyRequestWorksite" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyRequestWorksite" ENABLE ROW LEVEL SECURITY;

-- Resolving does not mutate the original UUID or snapshot. The selected
-- location and its public mapping must both belong to the same customer.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyWorksiteResolution" (
  "id" TEXT NOT NULL DEFAULT id('svlwr'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "draftWorksiteId" TEXT NOT NULL,
  "legacyLocationId" TEXT NOT NULL,
  "customerLocationId" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("draftWorksiteId", "companyId", "customerId")
    REFERENCES "serviceVisitLegacyDraftWorksite"("id", "companyId", "customerId") ON DELETE RESTRICT,
  FOREIGN KEY ("legacyLocationId", "companyId", "customerId", "customerLocationId")
    REFERENCES "serviceVisitLegacyLocation"("id", "companyId", "customerId", "customerLocationId") ON DELETE RESTRICT,
  FOREIGN KEY ("customerLocationId", "companyId", "customerId")
    REFERENCES "customerLocation"("id", "companyId", "customerId") ON DELETE RESTRICT,
  UNIQUE ("draftWorksiteId", "companyId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyWorksiteResolution_target_idx"
  ON "serviceVisitLegacyWorksiteResolution" ("customerLocationId", "companyId", "customerId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyWorksiteResolution_companyId_idx"
  ON "serviceVisitLegacyWorksiteResolution" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyWorksiteResolution_mapping_idx"
  ON "serviceVisitLegacyWorksiteResolution" ("legacyLocationId", "companyId", "customerId", "customerLocationId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyWorksiteResolution_createdBy_idx"
  ON "serviceVisitLegacyWorksiteResolution" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyWorksiteResolution_updatedBy_idx"
  ON "serviceVisitLegacyWorksiteResolution" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyWorksiteResolution" ENABLE ROW LEVEL SECURITY;

-- Operational rows are immutable; company deletion and audited backup restore
-- may remove or reload the whole company without turning history into edits.
CREATE OR REPLACE FUNCTION public.service_visit_legacy_worksite_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "company" WHERE id = OLD."companyId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'VISIT_WORKSITE_HISTORY_IMMUTABLE' USING ERRCODE = '23514';
END;
$$;
DO $$
DECLARE table_name TEXT;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['serviceVisitLegacyDraftWorksite', 'serviceVisitLegacyRequestWorksite', 'serviceVisitLegacyWorksiteResolution'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS worksite_history_immutable ON public.%I', table_name);
    EXECUTE format('CREATE TRIGGER worksite_history_immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.service_visit_legacy_worksite_immutable()', table_name);
  END LOOP;
END;
$$;
