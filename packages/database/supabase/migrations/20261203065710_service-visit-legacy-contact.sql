-- A legacy clients.id may be a contact other than the requester. Link it only
-- to a Carbon contact of the reconciled customer and company. Deleting the
-- contact revokes its mapping; no identity is inferred from email or names.
CREATE UNIQUE INDEX IF NOT EXISTS "customerContact_id_companyId_customerId_key"
  ON "customerContact" ("id", "companyId", "customerId");

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyContact" (
  "id" TEXT NOT NULL DEFAULT id('svlct'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "customerContactId" TEXT NOT NULL,
  "externalId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("customerContactId", "companyId", "customerId")
    REFERENCES "customerContact"("id", "companyId", "customerId") ON DELETE CASCADE,
  UNIQUE ("companyId", "externalId"),
  UNIQUE ("companyId", "customerContactId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyContact_customer_idx"
  ON "serviceVisitLegacyContact" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyContact_target_idx"
  ON "serviceVisitLegacyContact" ("customerContactId", "companyId", "customerId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyContact_createdBy_idx"
  ON "serviceVisitLegacyContact" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyContact_updatedBy_idx"
  ON "serviceVisitLegacyContact" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyContact" ENABLE ROW LEVEL SECURITY;
