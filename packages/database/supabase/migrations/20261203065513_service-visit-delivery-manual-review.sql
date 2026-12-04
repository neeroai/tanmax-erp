-- An operator's decision records who resolved an uncertain send and why.
-- It never causes a new external delivery.
ALTER TABLE "serviceVisitRequestDeliveryAttempt"
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "reviewedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  ADD COLUMN IF NOT EXISTS "reviewedAt" TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS "reviewNote" TEXT;

ALTER TABLE "serviceVisitRequestDeliveryAttempt"
  DROP CONSTRAINT IF EXISTS "serviceVisitRequestDeliveryAttempt_review_check";
ALTER TABLE "serviceVisitRequestDeliveryAttempt"
  ADD CONSTRAINT "serviceVisitRequestDeliveryAttempt_review_check" CHECK (
    "version" >= 0 AND (
      ("reviewedBy" IS NULL AND "reviewedAt" IS NULL AND "reviewNote" IS NULL)
      OR ("reviewedBy" IS NOT NULL AND "reviewedAt" IS NOT NULL
        AND "reviewNote" IS NOT NULL AND length(btrim("reviewNote")) BETWEEN 1 AND 2000
        AND status IN ('delivered', 'not_sent'))
    )
  );
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryAttempt_reviewedBy_idx"
  ON "serviceVisitRequestDeliveryAttempt" ("reviewedBy") WHERE "reviewedBy" IS NOT NULL;
