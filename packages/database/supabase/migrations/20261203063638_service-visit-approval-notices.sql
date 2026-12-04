-- Forked from 20261203062132_service-visit-reservation-transitions.sql.
-- Keep reservation synchronization and resource release in the visit write;
-- add an outbox intent for the customer's subsequent visit decision.
CREATE OR REPLACE FUNCTION service_visit_sync_reservation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_request_id text; v_request_status "serviceVisitRequestStatus"; v_request_version integer;
  v_recipient_type text; v_recipient_id text; v_command_id text; v_event_id text;
  v_actor text := COALESCE(NEW."updatedBy", 'system'); v_operation text;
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

  IF NOT (OLD.status = 'Pending' AND NEW.status = 'Scheduled') AND NEW.status <> 'Cancelled' THEN
    RETURN NEW;
  END IF;
  -- The expiry transaction writes its own specific event and delivery.
  IF NEW.status = 'Cancelled' AND EXISTS (
    SELECT 1 FROM "serviceVisitReservation" b WHERE b."companyId" = NEW."companyId"
      AND b."serviceVisitId" = NEW.id AND b.status = 'expired'
  ) THEN RETURN NEW; END IF;
  SELECT id, status, version, "requesterType", "requesterId"
    INTO v_request_id, v_request_status, v_request_version, v_recipient_type, v_recipient_id
    FROM "serviceVisitRequest" WHERE "companyId" = NEW."companyId" AND "resultVisitId" = NEW.id
      AND "requestType" = 'initial';
  -- Native visits and the first no-approval transition have no linked request
  -- yet; initial acceptance records its own event after linking the visit.
  IF v_request_id IS NULL THEN RETURN NEW; END IF;
  v_operation := CASE NEW.status WHEN 'Scheduled' THEN 'visit_scheduled' ELSE 'visit_cancelled' END;
  INSERT INTO "serviceVisitRequestCommand" ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
    VALUES (NEW."companyId", v_request_id, CASE WHEN v_actor = 'system' THEN 'system' ELSE 'employee' END, v_actor, v_operation, NEW.id,
      jsonb_build_object('visitId', NEW.id, 'status', NEW.status, 'reason', NEW.reason),
      jsonb_build_object('visitId', NEW.id, 'status', NEW.status), v_actor) RETURNING id INTO v_command_id;
  INSERT INTO "serviceVisitRequestEvent" ("companyId", "requestId", "commandId", "eventType", "fromStatus", "toStatus", version, "createdBy")
    VALUES (NEW."companyId", v_request_id, v_command_id, v_operation, v_request_status, v_request_status, v_request_version, v_actor)
    RETURNING id INTO v_event_id;
  INSERT INTO "serviceVisitRequestDelivery" ("companyId", "eventId", "recipientType", "recipientId", "createdBy")
    VALUES (NEW."companyId", v_event_id, v_recipient_type, v_recipient_id, v_actor);
  RETURN NEW;
END;
$$;
