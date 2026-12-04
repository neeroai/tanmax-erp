-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Lock the source before serviceVisit_guard locks its order. A replacement
-- copies the source fields, so do not accept a stale copy after an edit.
CREATE OR REPLACE FUNCTION service_visit_reschedule_source_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE source "serviceVisit"%ROWTYPE;
BEGIN
  IF NEW."rescheduledFromId" IS NULL OR NOT (
    TG_OP = 'INSERT' OR (OLD.status = 'Pending' AND NEW.status = 'Scheduled')
  ) THEN RETURN NEW; END IF;

  SELECT * INTO source FROM "serviceVisit"
    WHERE id = NEW."rescheduledFromId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND OR source.status NOT IN ('Scheduled', 'Not Done') THEN
    RAISE EXCEPTION 'VISIT_REPLACED_STARTED: the visit to replace is no longer available' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'INSERT' AND (
    NEW."visitTypeId" IS DISTINCT FROM source."visitTypeId"
    OR NEW."customerId" IS DISTINCT FROM source."customerId"
    OR NEW."customerLocationId" IS DISTINCT FROM source."customerLocationId"
    OR NEW."customerContactId" IS DISTINCT FROM source."customerContactId"
    OR NEW."salesOrderId" IS DISTINCT FROM source."salesOrderId"
    OR NEW.billable IS DISTINCT FROM source.billable
    OR NEW.notes IS DISTINCT FROM source.notes
  ) THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the visit changed while the replacement was prepared' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (SELECT 1 FROM "approvalRequest" a
    WHERE a."companyId" = NEW."companyId" AND a."documentType" = 'serviceVisit'
      AND a."documentId" = source.id AND a.status = 'Pending') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the visit already has a pending decision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Keep the source unchanged while a replacement or cancellation waits.
CREATE OR REPLACE FUNCTION service_visit_pending_change_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "serviceVisit" replacement
    WHERE replacement."companyId" = OLD."companyId"
      AND replacement."rescheduledFromId" = OLD.id AND replacement.status = 'Pending') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: a replacement is waiting for a decision' USING ERRCODE = '23514';
  END IF;
  IF OLD.status = 'Scheduled' AND NEW.status IN ('In Progress', 'Not Done')
    AND EXISTS (SELECT 1 FROM "approvalRequest" a
      WHERE a."companyId" = OLD."companyId" AND a."documentType" = 'serviceVisit'
        AND a."documentId" = OLD.id AND a.status = 'Pending') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: a cancellation is waiting for a decision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- An approval row is inserted first, as it is locked first when decided.
-- Once the visit row is locked, re-read its state and reject stale requests.
CREATE OR REPLACE FUNCTION service_visit_approval_insert_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_status "serviceVisitStatus";
BEGIN
  SELECT status INTO v_status FROM "serviceVisit"
    WHERE id = NEW."documentId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND OR v_status NOT IN ('Pending', 'Scheduled') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the visit no longer waits for a decision' USING ERRCODE = '23514';
  END IF;
  IF v_status = 'Scheduled' AND EXISTS (SELECT 1 FROM "serviceVisit" replacement
    WHERE replacement."companyId" = NEW."companyId"
      AND replacement."rescheduledFromId" = NEW."documentId" AND replacement.status = 'Pending') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: a replacement is waiting for a decision' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_a_reschedule_source_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_a_reschedule_source_guard" BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_reschedule_source_guard();
DROP TRIGGER IF EXISTS "serviceVisit_b_pending_change_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_b_pending_change_guard" BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_pending_change_guard();
DROP TRIGGER IF EXISTS "approvalRequest_visit_insert_guard" ON "approvalRequest";
CREATE TRIGGER "approvalRequest_visit_insert_guard" AFTER INSERT ON "approvalRequest"
  FOR EACH ROW WHEN (NEW."documentType" = 'serviceVisit' AND NEW.status = 'Pending'
    AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_approval_insert_guard();
