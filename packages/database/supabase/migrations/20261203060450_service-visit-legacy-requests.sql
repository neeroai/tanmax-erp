-- Request UUIDs are reconciled independently of any downstream consumer.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyRequest" (
  "id" TEXT NOT NULL DEFAULT id('svlr'),
  "companyId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "externalRequestId" UUID NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestId", "companyId") REFERENCES "serviceVisitRequest"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "requestId"),
  UNIQUE ("companyId", "externalRequestId")
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequest_companyId_idx" ON "serviceVisitLegacyRequest" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequest_requestId_idx" ON "serviceVisitLegacyRequest" ("requestId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequest_createdBy_idx" ON "serviceVisitLegacyRequest" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyRequest_updatedBy_idx" ON "serviceVisitLegacyRequest" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyRequest" ENABLE ROW LEVEL SECURITY;
