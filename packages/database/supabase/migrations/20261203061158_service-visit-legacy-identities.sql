-- Only verified reconciliation writes these records. A legacy customer
-- company is mapped to a Carbon company AND customer; many legacy companies
-- may belong to one Carbon company.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyCustomer" (
  "id" TEXT NOT NULL DEFAULT id('svlc'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "legacyCompanyId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("legacyCompanyId"),
  UNIQUE ("legacyCompanyId", "companyId", "customerId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyCustomer_companyId_idx" ON "serviceVisitLegacyCustomer" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyCustomer_customerId_idx" ON "serviceVisitLegacyCustomer" ("customerId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyCustomer_createdBy_idx" ON "serviceVisitLegacyCustomer" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyCustomer_updatedBy_idx" ON "serviceVisitLegacyCustomer" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyCustomer" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitLegacyIdentity" (
  "id" TEXT NOT NULL DEFAULT id('svli'),
  "companyId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "legacyCompanyId" UUID NOT NULL,
  "legacyUserId" UUID NOT NULL,
  "legacyClientId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("legacyCompanyId", "companyId", "customerId")
    REFERENCES "serviceVisitLegacyCustomer"("legacyCompanyId", "companyId", "customerId") ON DELETE RESTRICT,
  FOREIGN KEY ("userId", "companyId") REFERENCES "customerAccount"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("legacyClientId"),
  UNIQUE ("legacyUserId", "legacyClientId", "legacyCompanyId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyIdentity_companyId_idx" ON "serviceVisitLegacyIdentity" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyIdentity_customer_idx" ON "serviceVisitLegacyIdentity" ("legacyCompanyId", "companyId", "customerId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyIdentity_account_idx" ON "serviceVisitLegacyIdentity" ("userId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyIdentity_createdBy_idx" ON "serviceVisitLegacyIdentity" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyIdentity_updatedBy_idx" ON "serviceVisitLegacyIdentity" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyIdentity" ENABLE ROW LEVEL SECURITY;
