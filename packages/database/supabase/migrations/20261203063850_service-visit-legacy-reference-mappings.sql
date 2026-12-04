-- Verified legacy identities for the entities that a request and a visit
-- depend on. The privileged reconciler must also check customer ownership.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyLocation" (
  "id" TEXT NOT NULL DEFAULT id('svll'), "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
  "customerLocationId" TEXT NOT NULL REFERENCES "customerLocation"("id") ON DELETE RESTRICT,
  "externalId" UUID NOT NULL, "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION, "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"), FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"), UNIQUE ("companyId", "customerLocationId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyLocation_customer_idx" ON "serviceVisitLegacyLocation" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyLocation_location_idx" ON "serviceVisitLegacyLocation" ("customerLocationId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyLocation_createdBy_idx" ON "serviceVisitLegacyLocation" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyLocation_updatedBy_idx" ON "serviceVisitLegacyLocation" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyLocation" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyOrder" (
  "id" TEXT NOT NULL DEFAULT id('svlo'), "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
  "salesOrderId" TEXT NOT NULL REFERENCES "salesOrder"("id") ON DELETE RESTRICT,
  "externalId" UUID NOT NULL, "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION, "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"), FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"), UNIQUE ("companyId", "salesOrderId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyOrder_customer_idx" ON "serviceVisitLegacyOrder" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyOrder_order_idx" ON "serviceVisitLegacyOrder" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyOrder_createdBy_idx" ON "serviceVisitLegacyOrder" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyOrder_updatedBy_idx" ON "serviceVisitLegacyOrder" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyOrder" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyQuote" (
  "id" TEXT NOT NULL DEFAULT id('svlq'), "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
  "quoteId" TEXT NOT NULL REFERENCES "quote"("id") ON DELETE RESTRICT,
  "externalId" UUID NOT NULL, "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION, "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"), FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"), UNIQUE ("companyId", "quoteId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyQuote_customer_idx" ON "serviceVisitLegacyQuote" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyQuote_quote_idx" ON "serviceVisitLegacyQuote" ("quoteId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyQuote_createdBy_idx" ON "serviceVisitLegacyQuote" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyQuote_updatedBy_idx" ON "serviceVisitLegacyQuote" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyQuote" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyType" (
  "id" TEXT NOT NULL DEFAULT id('svlt'), "companyId" TEXT NOT NULL, "visitTypeId" TEXT NOT NULL,
  "externalCode" TEXT NOT NULL, "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION, "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"), FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("visitTypeId", "companyId") REFERENCES "serviceVisitType"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalCode"), UNIQUE ("companyId", "visitTypeId"), CHECK (btrim("externalCode") <> '')
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyType_createdBy_idx" ON "serviceVisitLegacyType" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyType_type_idx" ON "serviceVisitLegacyType" ("visitTypeId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyType_updatedBy_idx" ON "serviceVisitLegacyType" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyType" ENABLE ROW LEVEL SECURITY;
