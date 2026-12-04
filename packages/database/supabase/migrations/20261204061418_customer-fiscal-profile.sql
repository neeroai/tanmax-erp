-- Company, RFC and SAE account apart (decision d10, Javier 2026-12-04;
-- register PLA-F10). Measured in the SAE copy: 83 RFC have several accounts
-- and 2,135 of 3,187 accounts have no RFC, so the customer's name cannot be
-- its identity and its fiscal data cannot live on the customer row.
-- The SAE accounts of a customer are rows of "saeKey" (recordType customer).

-- Two customers of one company may share a name.
ALTER TABLE "customer" DROP CONSTRAINT IF EXISTS "customer_name_unique";
CREATE INDEX IF NOT EXISTS "customer_companyId_name_idx" ON "customer" ("companyId", "name");

-- Each version of a customer's fiscal data. A change adds a row; a row never
-- changes, so an invoice can point at the version it used, and two edits in a
-- row both stay (the old outbound procedure kept only the last one).
CREATE TABLE IF NOT EXISTS "customerFiscalProfile" (
  "id" TEXT NOT NULL DEFAULT id('cfp'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "customerId" TEXT NOT NULL,
  "sequence" BIGINT GENERATED ALWAYS AS IDENTITY,
  "rfc" TEXT NOT NULL CHECK ("rfc" ~ '^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$'),
  "legalName" TEXT NOT NULL CHECK (btrim("legalName") <> ''),
  "taxRegime" TEXT NOT NULL CHECK ("taxRegime" ~ '^[0-9]{3}$'),
  "cfdiUse" TEXT NOT NULL CHECK ("cfdiUse" ~ '^[A-Z]{1,2}[0-9]{2}$'),
  "postalCode" TEXT NOT NULL CHECK ("postalCode" ~ '^[0-9]{5}$'),
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "customerFiscalProfile_customer_idx"
  ON "customerFiscalProfile" ("customerId", "companyId", "sequence" DESC);
CREATE INDEX IF NOT EXISTS "customerFiscalProfile_companyId_rfc_idx" ON "customerFiscalProfile" ("companyId", "rfc");
CREATE INDEX IF NOT EXISTS "customerFiscalProfile_createdBy_idx" ON "customerFiscalProfile" ("createdBy");
CREATE INDEX IF NOT EXISTS "customerFiscalProfile_updatedBy_idx" ON "customerFiscalProfile" ("updatedBy");
ALTER TABLE "customerFiscalProfile" ENABLE ROW LEVEL SECURITY;

-- A version is history. Deleting its customer or company (a cascade, which
-- runs inside a trigger) still removes it.
CREATE OR REPLACE FUNCTION public.customer_fiscal_profile_immutable()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'A fiscal profile version cannot change: add a new version instead';
END;
$$;

DROP TRIGGER IF EXISTS "customerFiscalProfile_immutable" ON "customerFiscalProfile";
CREATE TRIGGER "customerFiscalProfile_immutable"
  BEFORE UPDATE OR DELETE ON "customerFiscalProfile"
  FOR EACH ROW EXECUTE FUNCTION public.customer_fiscal_profile_immutable();

-- The version in force: the newest of each customer.
CREATE OR REPLACE VIEW "customerFiscalProfileCurrent" WITH (security_invoker = true) AS
  SELECT DISTINCT ON ("customerId", "companyId") *
  FROM "customerFiscalProfile"
  ORDER BY "customerId", "companyId", "sequence" DESC;
