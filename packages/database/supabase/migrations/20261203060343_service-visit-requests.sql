-- Customer requests are distinct from visits: preferred windows do not reserve
-- capacity. Only the service role can access these records until the identity
-- bridge and its authorization are implemented.
DO $$ BEGIN
  CREATE TYPE "serviceVisitRequestStatus" AS ENUM (
    'submitted', 'under_review', 'accepted', 'converted', 'rejected', 'withdrawn', 'expired'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- A visit can correspond to multiple legacy reservation UUIDs. This table
-- records reconciled identities, not a second capacity or scheduling engine.
CREATE TABLE IF NOT EXISTS "serviceVisitReservation" (
  "id" TEXT NOT NULL DEFAULT id('svb'),
  "companyId" TEXT NOT NULL,
  "serviceVisitId" TEXT NOT NULL,
  "integration" TEXT NOT NULL,
  "externalId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("serviceVisitId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "integration", "externalId"),
  CHECK (btrim("integration") <> '')
);

CREATE INDEX IF NOT EXISTS "serviceVisitReservation_companyId_idx" ON "serviceVisitReservation" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitReservation_serviceVisitId_idx" ON "serviceVisitReservation" ("serviceVisitId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitReservation_createdBy_idx" ON "serviceVisitReservation" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitReservation_updatedBy_idx" ON "serviceVisitReservation" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitReservation" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitRequest" (
  "id" TEXT NOT NULL DEFAULT id('svr'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "visitTypeId" TEXT NOT NULL,
  "requestType" TEXT NOT NULL DEFAULT 'initial',
  "source" TEXT NOT NULL,
  "sourceRef" TEXT,
  "requesterType" TEXT NOT NULL,
  "requesterId" TEXT NOT NULL,
  "customerLocationId" TEXT REFERENCES "customerLocation"("id") ON DELETE RESTRICT,
  "locationDraft" JSONB,
  "customerContactId" TEXT REFERENCES "customerContact"("id") ON DELETE RESTRICT,
  "salesOrderId" TEXT REFERENCES "salesOrder"("id") ON DELETE RESTRICT,
  "quoteId" TEXT REFERENCES "quote"("id") ON DELETE RESTRICT,
  "description" TEXT NOT NULL,
  "context" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "status" "serviceVisitRequestStatus" NOT NULL DEFAULT 'submitted',
  "version" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT,
  "inboxCaseId" TEXT,
  "targetReservationId" TEXT,
  "resultVisitId" TEXT,
  "idempotencyKey" TEXT NOT NULL,
  "requestPayload" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("visitTypeId", "companyId") REFERENCES "serviceVisitType"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("inboxCaseId", "companyId") REFERENCES "inboxCase"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("targetReservationId", "companyId") REFERENCES "serviceVisitReservation"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("resultVisitId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE RESTRICT,
  CONSTRAINT "serviceVisitRequest_idempotency_key" UNIQUE ("companyId", "requesterType", "requesterId", "requestType", "idempotencyKey"),
  CHECK ("requestType" IN ('initial', 'reschedule', 'cancellation')),
  CHECK (btrim("source") <> '' AND btrim("requesterType") <> '' AND btrim("requesterId") <> ''),
  CHECK (btrim("description") <> '' AND btrim("idempotencyKey") <> ''),
  CHECK ("version" >= 0),
  CHECK (jsonb_typeof("context") = 'object' AND jsonb_typeof("requestPayload") = 'object'),
  CHECK ("locationDraft" IS NULL OR jsonb_typeof("locationDraft") = 'object')
);

CREATE INDEX IF NOT EXISTS "serviceVisitRequest_companyId_idx" ON "serviceVisitRequest" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_customerId_idx" ON "serviceVisitRequest" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_visitTypeId_idx" ON "serviceVisitRequest" ("visitTypeId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_customerLocationId_idx" ON "serviceVisitRequest" ("customerLocationId") WHERE "customerLocationId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_customerContactId_idx" ON "serviceVisitRequest" ("customerContactId") WHERE "customerContactId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_salesOrderId_idx" ON "serviceVisitRequest" ("salesOrderId") WHERE "salesOrderId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_quoteId_idx" ON "serviceVisitRequest" ("quoteId") WHERE "quoteId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_inboxCaseId_idx" ON "serviceVisitRequest" ("inboxCaseId", "companyId") WHERE "inboxCaseId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_targetReservationId_idx" ON "serviceVisitRequest" ("targetReservationId", "companyId") WHERE "targetReservationId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_resultVisitId_idx" ON "serviceVisitRequest" ("resultVisitId", "companyId") WHERE "resultVisitId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_createdBy_idx" ON "serviceVisitRequest" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequest_updatedBy_idx" ON "serviceVisitRequest" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequest" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitRequestWindow" (
  "id" TEXT NOT NULL DEFAULT id('svrw'),
  "companyId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "rank" SMALLINT NOT NULL,
  "startsAt" TIMESTAMPTZ NOT NULL,
  "endsAt" TIMESTAMPTZ NOT NULL,
  "timezone" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestId", "companyId") REFERENCES "serviceVisitRequest"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("requestId", "companyId", "rank"),
  CHECK ("rank" BETWEEN 1 AND 3 AND "endsAt" > "startsAt" AND btrim("timezone") <> '')
);

CREATE INDEX IF NOT EXISTS "serviceVisitRequestWindow_companyId_idx" ON "serviceVisitRequestWindow" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestWindow_createdBy_idx" ON "serviceVisitRequestWindow" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestWindow_updatedBy_idx" ON "serviceVisitRequestWindow" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestWindow" ENABLE ROW LEVEL SECURITY;
