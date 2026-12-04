-- Confirmation events and their internal delivery intent commit atomically with
-- the response. This outbox is not a delivery worker or evidence of delivery.
CREATE TABLE IF NOT EXISTS "serviceVisitConfirmationCommand" (
  "id" TEXT NOT NULL DEFAULT id('svcc'),
  "companyId" TEXT NOT NULL,
  "confirmationId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  payload JSONB NOT NULL,
  "fromStatus" TEXT,
  "toStatus" TEXT NOT NULL,
  version INTEGER NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("confirmationId", "companyId") REFERENCES "serviceVisitLegacyConfirmation"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "actorId", "idempotencyKey"),
  CHECK (btrim("idempotencyKey") <> '' AND jsonb_typeof(payload) = 'object'),
  CHECK ("toStatus" IN ('accepted', 'declined'))
);
CREATE INDEX IF NOT EXISTS "serviceVisitConfirmationCommand_confirmation_idx" ON "serviceVisitConfirmationCommand" ("confirmationId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitConfirmationCommand_createdBy_idx" ON "serviceVisitConfirmationCommand" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitConfirmationCommand_updatedBy_idx" ON "serviceVisitConfirmationCommand" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitConfirmationCommand" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitConfirmationDelivery" (
  "id" TEXT NOT NULL DEFAULT id('svcd'),
  "companyId" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "recipientRef" TEXT NOT NULL DEFAULT 'citas_operations',
  status TEXT NOT NULL DEFAULT 'pending',
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("commandId", "companyId") REFERENCES "serviceVisitConfirmationCommand"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("commandId", "companyId"),
  CHECK (status IN ('pending', 'processing', 'delivered', 'failed'))
);
CREATE INDEX IF NOT EXISTS "serviceVisitConfirmationDelivery_createdBy_idx" ON "serviceVisitConfirmationDelivery" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitConfirmationDelivery_updatedBy_idx" ON "serviceVisitConfirmationDelivery" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitConfirmationDelivery" ENABLE ROW LEVEL SECURITY;
