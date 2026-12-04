-- Keep source evidence with each distinct reservation and unverified resource.
-- NULL means the record has not been reconciled from an authoritative read.
ALTER TABLE "serviceVisitReservation" ADD COLUMN IF NOT EXISTS "sourceSnapshot" jsonb;
ALTER TABLE "serviceVisitResource" ADD COLUMN IF NOT EXISTS "sourceSnapshot" jsonb;
ALTER TABLE "serviceVisitReservation" DROP CONSTRAINT IF EXISTS "serviceVisitReservation_sourceSnapshot_object";
ALTER TABLE "serviceVisitReservation" ADD CONSTRAINT "serviceVisitReservation_sourceSnapshot_object"
  CHECK ("sourceSnapshot" IS NULL OR jsonb_typeof("sourceSnapshot") = 'object');
ALTER TABLE "serviceVisitResource" DROP CONSTRAINT IF EXISTS "serviceVisitResource_sourceSnapshot_object";
ALTER TABLE "serviceVisitResource" ADD CONSTRAINT "serviceVisitResource_sourceSnapshot_object"
  CHECK ("sourceSnapshot" IS NULL OR jsonb_typeof("sourceSnapshot") = 'object');
