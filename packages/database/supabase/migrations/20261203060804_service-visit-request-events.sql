-- The command receipt, event and delivery intent are committed with the
-- request. Nothing is delivered until a consumer processes the intent.
CREATE TABLE IF NOT EXISTS "serviceVisitRequestCommand" (
  "id" TEXT NOT NULL DEFAULT id('svrc'),
  "companyId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "actorType" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "idempotencyKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "result" JSONB NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestId", "companyId") REFERENCES "serviceVisitRequest"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("companyId", "actorType", "actorId", "operation", "idempotencyKey"),
  CHECK (btrim("actorType") <> '' AND btrim("actorId") <> '' AND btrim("operation") <> '' AND btrim("idempotencyKey") <> ''),
  CHECK (jsonb_typeof("payload") = 'object' AND jsonb_typeof("result") = 'object')
);
CREATE INDEX IF NOT EXISTS "serviceVisitRequestCommand_companyId_idx" ON "serviceVisitRequestCommand" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestCommand_requestId_idx" ON "serviceVisitRequestCommand" ("requestId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestCommand_createdBy_idx" ON "serviceVisitRequestCommand" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestCommand_updatedBy_idx" ON "serviceVisitRequestCommand" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestCommand" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitRequestEvent" (
  "id" TEXT NOT NULL DEFAULT id('svre'),
  "companyId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "fromStatus" "serviceVisitRequestStatus",
  "toStatus" "serviceVisitRequestStatus" NOT NULL,
  "version" INTEGER NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("requestId", "companyId") REFERENCES "serviceVisitRequest"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("commandId", "companyId") REFERENCES "serviceVisitRequestCommand"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("commandId", "companyId"),
  CHECK (btrim("eventType") <> '' AND "version" >= 0)
);
CREATE INDEX IF NOT EXISTS "serviceVisitRequestEvent_companyId_idx" ON "serviceVisitRequestEvent" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestEvent_requestId_idx" ON "serviceVisitRequestEvent" ("requestId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestEvent_createdBy_idx" ON "serviceVisitRequestEvent" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestEvent_updatedBy_idx" ON "serviceVisitRequestEvent" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestEvent" ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS "serviceVisitRequestDelivery" (
  "id" TEXT NOT NULL DEFAULT id('svrd'),
  "companyId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "recipientType" TEXT NOT NULL,
  "recipientId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("eventId", "companyId") REFERENCES "serviceVisitRequestEvent"("id", "companyId") ON DELETE CASCADE,
  UNIQUE ("eventId", "companyId", "recipientType", "recipientId"),
  CHECK (btrim("recipientType") <> '' AND btrim("recipientId") <> '' AND "attempts" >= 0),
  CHECK ("status" IN ('pending', 'processing', 'delivered', 'failed'))
);
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDelivery_companyId_idx" ON "serviceVisitRequestDelivery" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDelivery_createdBy_idx" ON "serviceVisitRequestDelivery" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDelivery_updatedBy_idx" ON "serviceVisitRequestDelivery" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestDelivery" ENABLE ROW LEVEL SECURITY;
