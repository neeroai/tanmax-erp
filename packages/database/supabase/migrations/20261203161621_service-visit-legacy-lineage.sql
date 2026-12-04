-- Carbon creates a new visit when it is rescheduled. The legacy API keeps
-- one appointment UUID across the chain and gives each reservation its own.
-- Resolve only a complete, same-customer chain with one unambiguous UUID.
-- This is SECURITY INVOKER: the caller must already be allowed to read the
-- visit and the service-only legacy mapping; no mapping is exposed by it.
CREATE OR REPLACE FUNCTION public.service_visit_legacy_appointment_id(p_company_id text, p_visit_id text)
RETURNS uuid LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH RECURSIVE chain AS (
    SELECT v.id, v."rescheduledFromId" AS parent, v."customerId", v."customerId" AS original_customer,
      ARRAY[v.id] AS seen, false AS cycle, 0 AS depth
    FROM public."serviceVisit" v WHERE v."companyId"=p_company_id AND v.id=p_visit_id
    UNION ALL
    SELECT parent.id, parent."rescheduledFromId", parent."customerId", child.original_customer,
      child.seen || parent.id, parent.id=ANY(child.seen), child.depth+1
    FROM chain child JOIN public."serviceVisit" parent ON parent.id=child.parent AND parent."companyId"=p_company_id
    WHERE child.parent IS NOT NULL AND NOT child.cycle AND child.depth < 1000
  ), resolved AS (
    SELECT count(*) AS visits, count(*) FILTER (WHERE parent IS NULL) AS roots,
      bool_or(cycle OR "customerId" IS DISTINCT FROM original_customer) AS invalid,
      count(DISTINCT a."externalId") AS identities, min(a."externalId"::text)::uuid AS external_id
    FROM chain c LEFT JOIN public."serviceVisitLegacyAppointment" a ON a."companyId"=p_company_id AND a."serviceVisitId"=c.id
  )
  SELECT CASE WHEN visits > 0 AND roots=1 AND NOT invalid AND identities=1 THEN external_id ELSE NULL END FROM resolved;
$$;

-- A replacement is a new Carbon visit but the old legacy booking was
-- rescheduled, not cancelled by the customer. Preserve that distinction.
CREATE OR REPLACE FUNCTION public.service_visit_sync_reservation()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_request_id text; v_request_status "serviceVisitRequestStatus"; v_request_version integer;
  v_recipient_type text; v_recipient_id text; v_command_id text; v_event_id text;
  v_actor text := COALESCE(NEW."updatedBy", 'system'); v_operation text;
  v_replacement boolean := false;
BEGIN
  PERFORM assert_company_access(NEW."companyId");
  IF NEW.status='Cancelled' THEN
    SELECT EXISTS (SELECT 1 FROM "serviceVisit" child
      JOIN "serviceVisitReservation" replacement ON replacement."companyId"=child."companyId"
        AND replacement."serviceVisitId"=child.id AND replacement.status IN ('tentative','scheduled')
      JOIN "serviceVisitReservation" original ON original."companyId"=replacement."companyId"
        AND original.integration=replacement.integration AND original."externalId"=replacement."replacesExternalId"
        AND original."serviceVisitId"=NEW.id
      WHERE child."companyId"=NEW."companyId" AND child."rescheduledFromId"=NEW.id AND child.status='Scheduled') INTO v_replacement;
  END IF;
  IF OLD.status = 'Pending' AND NEW.status = 'Scheduled' THEN
    UPDATE "serviceVisitReservation" SET status = 'scheduled', version = version + 1, "updatedAt" = now()
      WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW.id AND status = 'tentative';
  ELSIF NEW.status IN ('Cancelled', 'Not Done') THEN
    -- A booking replaced by the visit it was rescheduled to ends 'rescheduled', not 'cancelled'.
    UPDATE "serviceVisitReservation" AS original SET status=CASE WHEN v_replacement AND EXISTS (
      SELECT 1 FROM "serviceVisit" child JOIN "serviceVisitReservation" replacement
        ON replacement."companyId"=child."companyId" AND replacement."serviceVisitId"=child.id
        AND replacement.integration=original.integration AND replacement."replacesExternalId"=original."externalId"
        AND replacement.status IN ('tentative','scheduled')
      WHERE child."companyId"=NEW."companyId" AND child."rescheduledFromId"=NEW.id AND child.status='Scheduled'
    ) THEN 'rescheduled' ELSE 'cancelled' END,
      version=version+1, "updatedAt"=now()
      WHERE original."companyId"=NEW."companyId" AND original."serviceVisitId"=NEW.id
        AND original.status IN ('tentative','scheduled','dispatched','traveling','on_site');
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
  IF v_replacement THEN v_operation := 'visit_rescheduled'; END IF;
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
