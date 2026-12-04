-- SAE identity (decisions d07 and d08, Javier 2026-12-04): our internal id joins
-- records and is what travels to SAE; the SAE key is stored apart, exactly as
-- SAE wrote it (spaces and zeros included); a request to register a record in
-- SAE is confirmed only by reading the document back. Only the server writes
-- these tables (serviceOnly in the authz manifest).

-- Each SAE server and database a company reads. One active source per company,
-- and one SAE database never serves two companies.
CREATE TABLE IF NOT EXISTS "saeSource" (
  "id" TEXT NOT NULL DEFAULT id('sas'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "serverFingerprint" TEXT NOT NULL CHECK ("serverFingerprint" <> ''),
  "databaseName" TEXT NOT NULL CHECK ("databaseName" <> ''),
  "active" BOOLEAN NOT NULL DEFAULT true,
  "outboundPaused" BOOLEAN NOT NULL DEFAULT false,
  "pausedReason" TEXT,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "saeSource_active_company_key"
  ON "saeSource" ("companyId") WHERE "active";
CREATE UNIQUE INDEX IF NOT EXISTS "saeSource_active_fingerprint_key"
  ON "saeSource" ("serverFingerprint") WHERE "active";
CREATE INDEX IF NOT EXISTS "saeSource_createdBy_idx" ON "saeSource" ("createdBy");
CREATE INDEX IF NOT EXISTS "saeSource_updatedBy_idx" ON "saeSource" ("updatedBy");
ALTER TABLE "saeSource" ENABLE ROW LEVEL SECURITY;

-- Another server behind the same source stops every new request until someone
-- compares the counters and resumes it.
CREATE OR REPLACE FUNCTION public.sae_source_fingerprint_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW."serverFingerprint" IS DISTINCT FROM OLD."serverFingerprint" THEN
    NEW."outboundPaused" := true;
    NEW."pausedReason" := format('Server fingerprint changed from %s to %s',
      OLD."serverFingerprint", NEW."serverFingerprint");
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "saeSource_fingerprint_changed" ON "saeSource";
CREATE TRIGGER "saeSource_fingerprint_changed"
  BEFORE UPDATE OF "serverFingerprint" ON "saeSource"
  FOR EACH ROW EXECUTE FUNCTION public.sae_source_fingerprint_changed();

-- One of our records and one of its SAE keys. A record may have several keys
-- (a company with several SAE accounts); a key belongs to one record.
CREATE TABLE IF NOT EXISTS "saeKey" (
  "id" TEXT NOT NULL DEFAULT id('sak'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "sourceId" TEXT NOT NULL,
  "recordType" TEXT NOT NULL CHECK ("recordType" IN ('customer', 'quote', 'salesOrder', 'invoice', 'payment', 'item')),
  "recordId" TEXT NOT NULL CHECK ("recordId" <> ''),
  "saeKey" TEXT NOT NULL CHECK ("saeKey" <> ''),
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("sourceId", "companyId") REFERENCES "saeSource"("id", "companyId") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "saeKey_source_type_key"
  ON "saeKey" ("sourceId", "recordType", "saeKey");
CREATE INDEX IF NOT EXISTS "saeKey_record_idx" ON "saeKey" ("companyId", "recordType", "recordId");
CREATE INDEX IF NOT EXISTS "saeKey_sourceId_idx" ON "saeKey" ("sourceId", "companyId");
CREATE INDEX IF NOT EXISTS "saeKey_createdBy_idx" ON "saeKey" ("createdBy");
CREATE INDEX IF NOT EXISTS "saeKey_updatedBy_idx" ON "saeKey" ("updatedBy");
ALTER TABLE "saeKey" ENABLE ROW LEVEL SECURITY;

-- Each request to register one of our records in SAE. "expected" holds what
-- the document must read back as: amount, currency and line count.
CREATE TABLE IF NOT EXISTS "saeCommand" (
  "id" TEXT NOT NULL DEFAULT id('sac'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "sourceId" TEXT NOT NULL,
  "recordType" TEXT NOT NULL CHECK ("recordType" IN ('customer', 'quote', 'salesOrder', 'invoice', 'payment', 'item')),
  "recordId" TEXT NOT NULL CHECK ("recordId" <> ''),
  "operation" TEXT NOT NULL CHECK ("operation" IN ('create', 'update', 'cancel')),
  "expected" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Requested' CHECK ("status" IN ('Requested', 'Confirmed', 'Mismatch', 'Cancelled')),
  "saeKey" TEXT CHECK ("saeKey" <> ''),
  "readBack" JSONB,
  "confirmedAt" TIMESTAMP WITH TIME ZONE,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("sourceId", "companyId") REFERENCES "saeSource"("id", "companyId") ON DELETE RESTRICT
);
-- One open request per record and operation: a request made twice is one.
CREATE UNIQUE INDEX IF NOT EXISTS "saeCommand_open_key"
  ON "saeCommand" ("companyId", "sourceId", "recordType", "recordId", "operation")
  WHERE "status" IN ('Requested', 'Mismatch');
CREATE INDEX IF NOT EXISTS "saeCommand_record_idx" ON "saeCommand" ("companyId", "recordType", "recordId");
CREATE INDEX IF NOT EXISTS "saeCommand_sourceId_idx" ON "saeCommand" ("sourceId", "companyId");
CREATE INDEX IF NOT EXISTS "saeCommand_createdBy_idx" ON "saeCommand" ("createdBy");
CREATE INDEX IF NOT EXISTS "saeCommand_updatedBy_idx" ON "saeCommand" ("updatedBy");
ALTER TABLE "saeCommand" ENABLE ROW LEVEL SECURITY;

-- A difference between what we asked SAE to register and what SAE holds.
-- Nobody corrects it silently: it stays Open until a person resolves it.
CREATE TABLE IF NOT EXISTS "saeReconciliation" (
  "id" TEXT NOT NULL DEFAULT id('sar'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "sourceId" TEXT NOT NULL,
  "commandId" TEXT,
  "recordType" TEXT NOT NULL CHECK ("recordType" IN ('customer', 'quote', 'salesOrder', 'invoice', 'payment', 'item')),
  "recordId" TEXT NOT NULL,
  "differences" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Open' CHECK ("status" IN ('Open', 'Resolved')),
  "resolution" TEXT,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("sourceId", "companyId") REFERENCES "saeSource"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("commandId", "companyId") REFERENCES "saeCommand"("id", "companyId") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "saeReconciliation_open_command_key"
  ON "saeReconciliation" ("commandId") WHERE "status" = 'Open';
CREATE INDEX IF NOT EXISTS "saeReconciliation_company_status_idx" ON "saeReconciliation" ("companyId", "status");
CREATE INDEX IF NOT EXISTS "saeReconciliation_sourceId_idx" ON "saeReconciliation" ("sourceId", "companyId");
CREATE INDEX IF NOT EXISTS "saeReconciliation_commandId_idx" ON "saeReconciliation" ("commandId", "companyId");
CREATE INDEX IF NOT EXISTS "saeReconciliation_createdBy_idx" ON "saeReconciliation" ("createdBy");
CREATE INDEX IF NOT EXISTS "saeReconciliation_updatedBy_idx" ON "saeReconciliation" ("updatedBy");
ALTER TABLE "saeReconciliation" ENABLE ROW LEVEL SECURITY;

-- Asks SAE to register a record once. A second call while the first is open
-- returns the first; with other values it is refused.
CREATE OR REPLACE FUNCTION public.sae_command_request(
  p_company_id TEXT, p_source_id TEXT, p_record_type TEXT, p_record_id TEXT,
  p_operation TEXT, p_expected JSONB
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_source "saeSource"%ROWTYPE;
  v_id TEXT;
  v_open_expected JSONB;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_command_request is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(p_expected) IS DISTINCT FROM 'object'
     OR coalesce(p_expected->>'amount', '') !~ '^-?[0-9]+(\.[0-9]+)?$'
     OR coalesce(p_expected->>'currency', '') !~ '^[A-Z]{3}$'
     OR coalesce(p_expected->>'lineCount', '') !~ '^[0-9]+$' THEN
    RAISE EXCEPTION 'An SAE request needs amount, currency and lineCount' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO v_source FROM "saeSource"
    WHERE "id" = p_source_id AND "companyId" = p_company_id FOR SHARE;
  IF NOT FOUND OR NOT v_source."active" THEN
    RAISE EXCEPTION 'SAE source is not active for this company';
  END IF;
  IF v_source."outboundPaused" THEN
    RAISE EXCEPTION 'SAE source is paused: %', coalesce(v_source."pausedReason", 'no reason given');
  END IF;

  INSERT INTO "saeCommand" ("companyId", "sourceId", "recordType", "recordId", "operation", "expected")
    VALUES (p_company_id, p_source_id, p_record_type, p_record_id, p_operation, p_expected)
    ON CONFLICT ("companyId", "sourceId", "recordType", "recordId", "operation")
      WHERE "status" IN ('Requested', 'Mismatch') DO NOTHING
    RETURNING "id" INTO v_id;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  SELECT "id", "expected" INTO v_id, v_open_expected FROM "saeCommand"
    WHERE "companyId" = p_company_id AND "sourceId" = p_source_id
      AND "recordType" = p_record_type AND "recordId" = p_record_id
      AND "operation" = p_operation AND "status" IN ('Requested', 'Mismatch');
  IF v_open_expected IS DISTINCT FROM p_expected THEN
    RAISE EXCEPTION 'An open SAE request for this record has other values: %', v_id
      USING ERRCODE = 'unique_violation';
  END IF;
  RETURN v_id;
END;
$$;

-- Records what SAE read back for a request. It confirms, and links the SAE key,
-- only when amount, currency and line count all match and the key is not
-- another record's; otherwise the request is a Mismatch with one open
-- difference. Returns the request's status.
CREATE OR REPLACE FUNCTION public.sae_command_confirm(
  p_company_id TEXT, p_command_id TEXT, p_sae_key TEXT, p_read_back JSONB
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_cmd "saeCommand"%ROWTYPE;
  v_diff JSONB := '{}'::jsonb;
  v_owner TEXT;
  v_number TEXT := '^-?[0-9]+(\.[0-9]+)?$';
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_command_confirm is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_sae_key IS NULL OR p_sae_key = '' OR jsonb_typeof(p_read_back) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'A confirmation needs the SAE key and the document read back' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  SELECT * INTO v_cmd FROM "saeCommand"
    WHERE "id" = p_command_id AND "companyId" = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAE request % not found', p_command_id;
  END IF;
  IF v_cmd."status" = 'Cancelled' THEN
    RAISE EXCEPTION 'SAE request % was cancelled', p_command_id;
  END IF;
  IF v_cmd."status" = 'Confirmed' THEN
    IF v_cmd."saeKey" = p_sae_key THEN RETURN 'Confirmed'; END IF;
    RAISE EXCEPTION 'SAE request % is already confirmed with another key', p_command_id;
  END IF;

  IF coalesce(p_read_back->>'amount', '') !~ v_number
     OR (p_read_back->>'amount')::numeric <> (v_cmd."expected"->>'amount')::numeric THEN
    v_diff := v_diff || jsonb_build_object('amount', jsonb_build_object(
      'expected', v_cmd."expected"->'amount', 'actual', p_read_back->'amount'));
  END IF;
  IF (p_read_back->>'currency') IS DISTINCT FROM (v_cmd."expected"->>'currency') THEN
    v_diff := v_diff || jsonb_build_object('currency', jsonb_build_object(
      'expected', v_cmd."expected"->'currency', 'actual', p_read_back->'currency'));
  END IF;
  IF coalesce(p_read_back->>'lineCount', '') !~ '^[0-9]+$'
     OR (p_read_back->>'lineCount')::int <> (v_cmd."expected"->>'lineCount')::int THEN
    v_diff := v_diff || jsonb_build_object('lineCount', jsonb_build_object(
      'expected', v_cmd."expected"->'lineCount', 'actual', p_read_back->'lineCount'));
  END IF;
  SELECT "recordId" INTO v_owner FROM "saeKey"
    WHERE "sourceId" = v_cmd."sourceId" AND "recordType" = v_cmd."recordType" AND "saeKey" = p_sae_key;
  IF v_owner IS NOT NULL AND v_owner <> v_cmd."recordId" THEN
    v_diff := v_diff || jsonb_build_object('saeKey', jsonb_build_object(
      'expected', v_cmd."recordId", 'actual', v_owner));
  END IF;

  IF v_diff = '{}'::jsonb THEN
    UPDATE "saeCommand" SET "status" = 'Confirmed', "saeKey" = p_sae_key,
      "readBack" = p_read_back, "confirmedAt" = now(), "updatedAt" = now()
      WHERE "id" = v_cmd."id" AND "companyId" = p_company_id;
    INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
      VALUES (p_company_id, v_cmd."sourceId", v_cmd."recordType", v_cmd."recordId", p_sae_key)
      ON CONFLICT ("sourceId", "recordType", "saeKey") DO NOTHING;
    RETURN 'Confirmed';
  END IF;

  UPDATE "saeCommand" SET "status" = 'Mismatch', "saeKey" = p_sae_key,
    "readBack" = p_read_back, "updatedAt" = now()
    WHERE "id" = v_cmd."id" AND "companyId" = p_company_id;
  INSERT INTO "saeReconciliation" ("companyId", "sourceId", "commandId", "recordType", "recordId", "differences")
    VALUES (p_company_id, v_cmd."sourceId", v_cmd."id", v_cmd."recordType", v_cmd."recordId", v_diff)
    ON CONFLICT ("commandId") WHERE "status" = 'Open'
      DO UPDATE SET "differences" = excluded."differences", "updatedAt" = now();
  RETURN 'Mismatch';
END;
$$;

REVOKE ALL ON FUNCTION public.sae_command_request(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sae_command_confirm(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sae_command_request(TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.sae_command_confirm(TEXT, TEXT, TEXT, JSONB) TO service_role;
