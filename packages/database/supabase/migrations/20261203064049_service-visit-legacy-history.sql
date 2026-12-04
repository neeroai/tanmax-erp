-- Preserve the appointment's historical context and the reservation chain.
-- A missing predecessor is an unresolved import, never a fabricated link.
ALTER TABLE "serviceVisitLegacyAppointment"
  ADD COLUMN IF NOT EXISTS "quoteId" TEXT REFERENCES "quote"("id") ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "legacySnapshot" JSONB;
CREATE INDEX IF NOT EXISTS "serviceVisitLegacyAppointment_quoteId_idx"
  ON "serviceVisitLegacyAppointment" ("quoteId") WHERE "quoteId" IS NOT NULL;

ALTER TABLE "serviceVisitReservation" ADD COLUMN IF NOT EXISTS "replacesExternalId" UUID;
DO $$ BEGIN
  ALTER TABLE "serviceVisitReservation" ADD CONSTRAINT "serviceVisitReservation_replacesExternalId_fkey"
    FOREIGN KEY ("companyId", integration, "replacesExternalId")
    REFERENCES "serviceVisitReservation" ("companyId", integration, "externalId") ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS "serviceVisitReservation_replacesExternalId_idx"
  ON "serviceVisitReservation" ("companyId", integration, "replacesExternalId") WHERE "replacesExternalId" IS NOT NULL;

ALTER TABLE "serviceVisitReservationResource" ADD COLUMN IF NOT EXISTS "assignmentRole" TEXT NOT NULL DEFAULT 'primary';
DO $$ BEGIN
  ALTER TABLE "serviceVisitReservationResource" ADD CONSTRAINT "serviceVisitReservationResource_assignmentRole_check"
    CHECK (btrim("assignmentRole") <> '');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
