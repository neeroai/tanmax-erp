-- Source confirmation identity and history are separate from Carbon's single
-- customerConfirmedAt. A missing row is not a pending confirmation.
CREATE TABLE IF NOT EXISTS "serviceVisitLegacyConfirmation" (
  "id" TEXT NOT NULL DEFAULT id('svlc'),
  "companyId" TEXT NOT NULL,
  "reservationId" TEXT NOT NULL,
  "externalId" UUID NOT NULL,
  "partyType" TEXT NOT NULL,
  "partyRef" TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT,
  version INTEGER NOT NULL,
  "respondedAt" TIMESTAMPTZ,
  "sourceCreatedAt" TIMESTAMPTZ NOT NULL,
  "sourceUpdatedAt" TIMESTAMPTZ NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("reservationId", "companyId") REFERENCES "serviceVisitReservation"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("companyId", "externalId"),
  UNIQUE ("companyId", "reservationId", "partyType", "partyRef"),
  CHECK (status IN ('pending', 'accepted', 'declined', 'expired'))
);
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyConfirmation_reservation_idx"
  ON "serviceVisitLegacyConfirmation" ("reservationId", "companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyConfirmation_createdBy_idx"
  ON "serviceVisitLegacyConfirmation" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyConfirmation_updatedBy_idx"
  ON "serviceVisitLegacyConfirmation" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitLegacyConfirmation" ENABLE ROW LEVEL SECURITY;
