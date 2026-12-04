-- Each required channel has an independent delivery record. A blocked channel
-- is not an attempted delivery; an interrupted attempt is never retried blind.
CREATE TABLE IF NOT EXISTS "serviceVisitRequestDeliveryAttempt" (
  "id" TEXT NOT NULL DEFAULT id('svda'),
  "companyId" TEXT NOT NULL,
  "deliveryId" TEXT NOT NULL,
  "channel" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'blocked',
  "reviewReason" TEXT NOT NULL,
  "attemptedAt" TIMESTAMPTZ,
  "completedAt" TIMESTAMPTZ,
  "providerReference" TEXT,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("deliveryId", "companyId") REFERENCES "serviceVisitRequestDelivery"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("deliveryId", "companyId", "channel"),
  CHECK ("channel" IN ('email', 'whatsapp', 'unresolved')),
  CHECK ("status" IN ('blocked', 'attempting', 'delivered', 'not_sent', 'uncertain')),
  CHECK (btrim("reviewReason") <> ''),
  CHECK (("status" = 'blocked' AND "attemptedAt" IS NULL AND "completedAt" IS NULL)
      OR ("status" = 'attempting' AND "attemptedAt" IS NOT NULL AND "completedAt" IS NULL)
      OR ("status" IN ('delivered', 'not_sent', 'uncertain') AND "attemptedAt" IS NOT NULL AND "completedAt" IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryAttempt_companyId_idx" ON "serviceVisitRequestDeliveryAttempt" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryAttempt_deliveryId_idx" ON "serviceVisitRequestDeliveryAttempt" ("deliveryId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryAttempt_createdBy_idx" ON "serviceVisitRequestDeliveryAttempt" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryAttempt_updatedBy_idx" ON "serviceVisitRequestDeliveryAttempt" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestDeliveryAttempt" ENABLE ROW LEVEL SECURITY;
