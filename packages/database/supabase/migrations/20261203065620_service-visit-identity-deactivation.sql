-- A customer's deactivation removes customerAccount. The verified legacy
-- identity must disappear with that account, while request history remains.
ALTER TABLE "serviceVisitLegacyIdentity"
  DROP CONSTRAINT IF EXISTS "serviceVisitLegacyIdentity_userId_companyId_fkey";
ALTER TABLE "serviceVisitLegacyIdentity"
  ADD CONSTRAINT "serviceVisitLegacyIdentity_userId_companyId_fkey"
  FOREIGN KEY ("userId", "companyId")
  REFERENCES "customerAccount" ("id", "companyId") ON DELETE CASCADE;
