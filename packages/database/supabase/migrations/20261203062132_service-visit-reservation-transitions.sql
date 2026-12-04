-- Carbon's approval takes approvalRequest then serviceVisit. These triggers
-- run while the visit row is locked and take the reservation afterwards.
CREATE OR REPLACE FUNCTION service_visit_reservation_expiry_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(NEW."companyId");
  PERFORM id FROM "serviceVisitReservation"
    WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW.id
      AND status IN ('tentative', 'expired') FOR UPDATE;
  IF EXISTS (SELECT 1 FROM "serviceVisitReservation"
    WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW.id
      AND (status = 'expired' OR (status = 'tentative' AND "holdExpiresAt" <= clock_timestamp()))) THEN
    RAISE EXCEPTION 'VISIT_HOLD_EXPIRED: the tentative reservation expired' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_reservation_expiry_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_reservation_expiry_guard"
  BEFORE UPDATE OF status ON "serviceVisit" FOR EACH ROW
  WHEN (OLD.status = 'Pending' AND NEW.status = 'Scheduled'
    AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_reservation_expiry_guard();

-- An accepted or cancelled Carbon visit and its reservation cannot disagree.
-- Expiration sets the reservation to expired before cancelling the visit, so
-- this function preserves that more precise terminal state.
CREATE OR REPLACE FUNCTION service_visit_sync_reservation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(NEW."companyId");
  IF OLD.status = 'Pending' AND NEW.status = 'Scheduled' THEN
    UPDATE "serviceVisitReservation" SET status = 'scheduled', version = version + 1, "updatedAt" = now()
      WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW.id AND status = 'tentative';
  ELSIF NEW.status IN ('Cancelled', 'Not Done') THEN
    UPDATE "serviceVisitReservation" SET status = 'cancelled', version = version + 1, "updatedAt" = now()
      WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW.id
        AND status IN ('tentative', 'scheduled', 'dispatched', 'traveling', 'on_site');
    UPDATE "serviceVisitReservationResource" AS assigned SET "blocksCapacity" = false, "updatedAt" = now()
      FROM "serviceVisitReservation" AS reservation
      WHERE assigned."companyId" = NEW."companyId" AND assigned."companyId" = reservation."companyId"
        AND assigned."reservationId" = reservation.id AND reservation."serviceVisitId" = NEW.id
        AND assigned."blocksCapacity";
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_sync_reservation" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_sync_reservation"
  AFTER UPDATE OF status ON "serviceVisit" FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_sync_reservation();
