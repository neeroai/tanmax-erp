-- SPDX-License-Identifier: AGPL-3.0-only
-- Staging is not an import or a cutover certificate. Preserve the original
-- source request, windows and events without dispatching historical notices.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyRequestSnapshot" (
  id TEXT NOT NULL DEFAULT id('svlrs'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "customerId" TEXT NOT NULL,
  "legacyCompanyId" UUID NOT NULL,
  "externalRequestId" UUID NOT NULL,
  "sourceVersion" INTEGER NOT NULL CHECK ("sourceVersion" >= 0),
  snapshot JSONB NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedBy" TEXT REFERENCES "user"(id) ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY (id, "companyId"),
  CONSTRAINT "serviceVisitLegacyRequestSnapshot_customer_fkey"
    FOREIGN KEY ("legacyCompanyId", "companyId", "customerId")
    REFERENCES "serviceVisitLegacyCustomer" ("legacyCompanyId", "companyId", "customerId")
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  UNIQUE ("companyId", "legacyCompanyId", "externalRequestId"),
  CHECK (jsonb_typeof(snapshot) = 'object'
    AND (snapshot->>'id') IS NOT DISTINCT FROM "externalRequestId"::text
    AND (snapshot->>'empresa_id') IS NOT DISTINCT FROM "legacyCompanyId"::text
    AND (snapshot->>'version') IS NOT DISTINCT FROM "sourceVersion"::text
    AND jsonb_typeof(snapshot->'windows') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof(snapshot->'events') IS NOT DISTINCT FROM 'array'),
  CHECK ("updatedBy" IS NULL AND "updatedAt" IS NULL)
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestSnapshot_customer_idx"
  ON "serviceVisitLegacyRequestSnapshot" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestSnapshot_idempotency_idx"
  ON "serviceVisitLegacyRequestSnapshot" ("companyId", "legacyCompanyId", (snapshot->>'requester_id'), (snapshot->>'idempotency_key'));
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestSnapshot_createdBy_idx"
  ON "serviceVisitLegacyRequestSnapshot" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequestSnapshot_updatedBy_idx"
  ON "serviceVisitLegacyRequestSnapshot" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyRequestSnapshot" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.service_visit_legacy_request_snapshot_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "company" WHERE id = OLD."companyId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'VISIT_REQUEST_SNAPSHOT_IMMUTABLE' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS visit_request_snapshot_immutable ON "serviceVisitLegacyRequestSnapshot";
CREATE TRIGGER visit_request_snapshot_immutable
  BEFORE UPDATE OR DELETE ON "serviceVisitLegacyRequestSnapshot"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_legacy_request_snapshot_immutable();

-- Keep the source submission time separate from Carbon's creation audit.
-- It is accepted only with the matching, immutable same-customer snapshot.
ALTER TABLE "serviceVisitRequest" DROP CONSTRAINT IF EXISTS "serviceVisitRequest_source_snapshot_fkey";
ALTER TABLE "serviceVisitRequest" DROP CONSTRAINT IF EXISTS "serviceVisitRequest_source_snapshot_pair";
ALTER TABLE "serviceVisitRequest"
  ADD COLUMN IF NOT EXISTS "sourceSubmittedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "sourceSnapshotId" TEXT,
  ADD CONSTRAINT "serviceVisitRequest_source_snapshot_fkey"
    FOREIGN KEY ("sourceSnapshotId", "companyId") REFERENCES "serviceVisitLegacyRequestSnapshot" (id, "companyId")
    ON DELETE NO ACTION DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "serviceVisitRequest_source_snapshot_pair" CHECK (
    ("sourceSubmittedAt" IS NULL) = ("sourceSnapshotId" IS NULL)
    AND "sourceSnapshotId" IS NOT DISTINCT FROM ("requestPayload"->>'legacySnapshotId')
  );
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_source_submitted_idx" ON "serviceVisitRequest"
  ("companyId", (coalesce("sourceSubmittedAt", "createdAt")) DESC, id DESC);
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_source_snapshot_idx" ON "serviceVisitRequest" ("sourceSnapshotId", "companyId")
  WHERE "sourceSnapshotId" IS NOT NULL;
CREATE OR REPLACE FUNCTION public.service_visit_request_source_time_guard()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_source_time TIMESTAMPTZ;
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW."sourceSubmittedAt" IS DISTINCT FROM OLD."sourceSubmittedAt"
      OR NEW."sourceSnapshotId" IS DISTINCT FROM OLD."sourceSnapshotId"
      OR (OLD."sourceSnapshotId" IS NOT NULL AND (NEW."companyId", NEW."customerId") IS DISTINCT FROM (OLD."companyId", OLD."customerId"))
      OR (NEW."requestPayload"->>'legacySnapshotId') IS DISTINCT FROM (OLD."requestPayload"->>'legacySnapshotId') THEN
      RAISE EXCEPTION 'VISIT_REQUEST_SOURCE_TIME_IMMUTABLE' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."sourceSubmittedAt" IS NULL THEN
    IF NEW."sourceSnapshotId" IS NOT NULL OR NEW."requestPayload" ? 'legacySnapshotId' THEN
      RAISE EXCEPTION 'VISIT_REQUEST_SOURCE_TIME_REQUIRED' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT (snapshot->>'submitted_at')::timestamptz INTO v_source_time FROM "serviceVisitLegacyRequestSnapshot"
    WHERE id=NEW."sourceSnapshotId" AND "companyId"=NEW."companyId" AND "customerId"=NEW."customerId"
    FOR SHARE;
  IF NOT FOUND OR v_source_time IS DISTINCT FROM NEW."sourceSubmittedAt" THEN
    RAISE EXCEPTION 'VISIT_REQUEST_SOURCE_TIME_UNVERIFIED' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS visit_request_source_time_guard ON "serviceVisitRequest";
CREATE TRIGGER visit_request_source_time_guard BEFORE INSERT OR UPDATE ON "serviceVisitRequest"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_request_source_time_guard();
