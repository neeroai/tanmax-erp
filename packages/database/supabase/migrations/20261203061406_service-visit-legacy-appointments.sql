-- Preserve a legacy appointment UUID separately from its reservation UUIDs.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyAppointment" (
  "id" TEXT NOT NULL DEFAULT id('svla'),
  "companyId" TEXT NOT NULL,
  "serviceVisitId" TEXT NOT NULL,
  "externalId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("serviceVisitId", "companyId") REFERENCES "serviceVisit"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"),
  UNIQUE ("companyId", "serviceVisitId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyAppointment_companyId_idx" ON "serviceVisitLegacyAppointment" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyAppointment_createdBy_idx" ON "serviceVisitLegacyAppointment" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyAppointment_updatedBy_idx" ON "serviceVisitLegacyAppointment" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyAppointment" ENABLE ROW LEVEL SECURITY;
