-- Exact slot boundaries are company configuration, not product defaults.
-- This representation is service-only until the native and legacy writers
-- share one capacity protocol. With an approval rule, a hold is tentative;
-- without one, the visit is scheduled immediately.
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS "serviceVisitSlotConfiguration" (
  "companyId" TEXT PRIMARY KEY REFERENCES "company"("id") ON DELETE CASCADE,
  timezone TEXT NOT NULL,
  "morningStart" TIME NOT NULL,
  "morningEnd" TIME NOT NULL,
  "afternoonStart" TIME NOT NULL,
  "afternoonEnd" TIME NOT NULL,
  "dayStart" TIME NOT NULL,
  "dayEnd" TIME NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  CHECK (btrim(timezone) <> ''),
  CHECK ("morningStart" < "morningEnd" AND "morningEnd" <= "afternoonStart" AND "afternoonStart" < "afternoonEnd"),
  CHECK ("dayStart" <= "morningStart" AND "dayEnd" >= "afternoonEnd" AND "dayStart" < "dayEnd")
);
CREATE INDEX IF NOT EXISTS "serviceVisitSlotConfiguration_createdBy_idx" ON "serviceVisitSlotConfiguration" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitSlotConfiguration_updatedBy_idx" ON "serviceVisitSlotConfiguration" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitSlotConfiguration" ENABLE ROW LEVEL SECURITY;

-- Unreconciled historical identities may have no booking details yet. Once
-- state is known, the exact interval and timezone are required.
ALTER TABLE "serviceVisitReservation"
  ADD COLUMN IF NOT EXISTS "startsAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "endsAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS timezone TEXT,
  ADD COLUMN IF NOT EXISTS "holdExpiresAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS status TEXT,
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0;

DO $$ BEGIN
  ALTER TABLE "serviceVisitReservation" ADD CONSTRAINT "serviceVisitReservation_details_check"
    CHECK (version >= 0 AND (status IS NULL OR
      (status IN ('tentative', 'scheduled', 'dispatched', 'traveling', 'on_site', 'completed', 'cancelled', 'no_show', 'rescheduled', 'expired')
       AND "startsAt" IS NOT NULL AND "endsAt" IS NOT NULL AND "startsAt" < "endsAt"
       AND timezone IS NOT NULL AND btrim(timezone) <> ''
       AND (status <> 'tentative' OR ("holdExpiresAt" IS NOT NULL AND "holdExpiresAt" > "createdAt")))));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS "serviceVisitResource" (
  "id" TEXT NOT NULL DEFAULT id('svrsc'),
  "companyId" TEXT NOT NULL,
  "externalId" UUID NOT NULL,
  "resourceType" TEXT NOT NULL,
  "crewId" TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("crewId", "companyId") REFERENCES "crew"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"),
  CHECK ("resourceType" IN ('person', 'crew', 'contractor', 'vehicle', 'equipment', 'facility'))
);
CREATE INDEX IF NOT EXISTS "serviceVisitResource_companyId_idx" ON "serviceVisitResource" ("companyId");
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitResource_crewId_key" ON "serviceVisitResource" ("crewId", "companyId") WHERE "crewId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitResource_createdBy_idx" ON "serviceVisitResource" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitResource_updatedBy_idx" ON "serviceVisitResource" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitResource" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitReservationResource" (
  "id" TEXT NOT NULL DEFAULT id('svrr'),
  "companyId" TEXT NOT NULL,
  "reservationId" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "isPrimary" BOOLEAN NOT NULL DEFAULT FALSE,
  "startsAt" TIMESTAMPTZ NOT NULL,
  "endsAt" TIMESTAMPTZ NOT NULL,
  "blocksCapacity" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("reservationId", "companyId") REFERENCES "serviceVisitReservation"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("resourceId", "companyId") REFERENCES "serviceVisitResource"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("reservationId", "resourceId", "companyId"),
  CHECK ("startsAt" < "endsAt")
);
-- The extension may already exist in another schema. Resolve its operator
-- class from the installed extension rather than assuming its namespace.
DO $$ DECLARE extension_schema TEXT; BEGIN
  SELECT n.nspname INTO extension_schema FROM pg_extension e
    JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'btree_gist';
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'serviceVisitReservationResource_overlap'
    AND conrelid = '"serviceVisitReservationResource"'::regclass) THEN
    EXECUTE format('ALTER TABLE "serviceVisitReservationResource" ADD CONSTRAINT "serviceVisitReservationResource_overlap" EXCLUDE USING gist ("companyId" %I.gist_text_ops WITH =, "resourceId" %I.gist_text_ops WITH =, tstzrange("startsAt", "endsAt", ''[)'') WITH &&) WHERE ("blocksCapacity")', extension_schema, extension_schema);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS "serviceVisitReservationResource_companyId_idx" ON "serviceVisitReservationResource" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitReservationResource_resourceId_idx" ON "serviceVisitReservationResource" ("resourceId", "companyId");
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitReservationResource_primary_key" ON "serviceVisitReservationResource" ("reservationId", "companyId") WHERE "isPrimary";
CREATE INDEX IF NOT EXISTS "serviceVisitReservationResource_createdBy_idx" ON "serviceVisitReservationResource" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitReservationResource_updatedBy_idx" ON "serviceVisitReservationResource" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitReservationResource" ENABLE ROW LEVEL SECURITY;
