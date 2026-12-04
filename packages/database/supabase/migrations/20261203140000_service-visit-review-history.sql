-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- A review is part of the immutable transition history, not just the latest
-- mutable visit fields. Historical events with no recorded rating stay NULL.
ALTER TABLE "serviceVisitEvent" ADD COLUMN IF NOT EXISTS "reviewRating" SMALLINT
  CHECK ("reviewRating" BETWEEN 1 AND 5);

-- Forked from 20261202150130_service-visits.sql; the restore-specific trigger
-- remains in 20261203041035_service-visit-backup-restore.sql.
CREATE OR REPLACE FUNCTION service_visit_log()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."status" = OLD."status" THEN
    RETURN NULL;
  END IF;
  INSERT INTO "serviceVisitEvent"
    ("companyId", "serviceVisitId", "fromStatus", "status", "reason", "reviewRating", "createdBy")
  VALUES (NEW."companyId", NEW."id", CASE WHEN TG_OP = 'UPDATE' THEN OLD."status" END, NEW."status",
    CASE WHEN NEW."status" IN ('Cancelled', 'Not Done') THEN NEW."reason"
         WHEN NEW."status" = 'In Progress' OR
           (TG_OP = 'UPDATE' AND OLD."status" = 'To Validate' AND NEW."status" = 'Completed')
           THEN NEW."comment" END,
    CASE WHEN TG_OP = 'UPDATE' AND OLD."status" = 'To Validate'
      AND NEW."status" IN ('In Progress', 'Completed') THEN NEW."rating" END,
    COALESCE(NEW."updatedBy", NEW."createdBy"));
  RETURN NULL;
END;
$$;
