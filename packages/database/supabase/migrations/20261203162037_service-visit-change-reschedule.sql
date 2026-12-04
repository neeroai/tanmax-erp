ALTER TABLE public."serviceVisitRequest" DROP CONSTRAINT IF EXISTS "serviceVisitRequest_changeApproval_check";
ALTER TABLE public."serviceVisitRequest" ADD CONSTRAINT "serviceVisitRequest_changeApproval_check"
  CHECK (("changeApprovalId" IS NULL AND "changeApprovalBookingVersion" IS NULL)
    OR ("changeApprovalId" IS NOT NULL AND "changeApprovalBookingVersion" IS NOT NULL
      AND "changeApprovalBookingVersion" >= 0 AND "requestType" IN ('cancellation','reschedule')));

-- Expiry must identify exactly one initial or replacement request.
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitRequest_result_owner_key"
  ON public."serviceVisitRequest" ("companyId", "resultVisitId")
  WHERE "requestType" IN ('initial','reschedule') AND "resultVisitId" IS NOT NULL;

-- Visit closure synchronizes all its live bookings. A customer change must
-- not silently close a different legacy booking of the same appointment.
CREATE OR REPLACE FUNCTION public.service_visit_change_single_booking_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target text; booking_count integer;
BEGIN
  IF current_setting('app.backup_load',true)='on' THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  SELECT r."targetReservationId" INTO target FROM "serviceVisitRequest" r
    JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
    WHERE r."companyId"=NEW."companyId" AND b."serviceVisitId"=NEW.id AND (
      (r."requestType"='cancellation' AND r.status='accepted' AND r."changeApprovalId" IS NOT NULL AND r."resultVisitId"=NEW.id)
      OR (r."requestType"='reschedule' AND r.status IN ('accepted','converted') AND EXISTS (
        SELECT 1 FROM "serviceVisit" child WHERE child.id=r."resultVisitId" AND child."companyId"=r."companyId"
          AND child."rescheduledFromId"=NEW.id AND child.status='Scheduled'))
    ) LIMIT 1;
  IF target IS NULL THEN RETURN NEW; END IF;
  PERFORM id FROM "serviceVisitReservation" WHERE "companyId"=NEW."companyId" AND "serviceVisitId"=NEW.id
    AND status IN ('tentative','scheduled','dispatched','traveling','on_site') ORDER BY id FOR UPDATE;
  SELECT count(*) INTO booking_count FROM "serviceVisitReservation" WHERE "companyId"=NEW."companyId" AND "serviceVisitId"=NEW.id
    AND status IN ('tentative','scheduled','dispatched','traveling','on_site');
  IF booking_count <> 1 OR NOT EXISTS (SELECT 1 FROM "serviceVisitReservation" WHERE id=target AND "companyId"=NEW."companyId"
    AND "serviceVisitId"=NEW.id AND status IN ('scheduled','dispatched')) THEN
    RAISE EXCEPTION 'VISIT_CHANGE_MULTIPLE_BOOKINGS: reconcile the other reservations first' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_change_single_booking_guard" ON public."serviceVisit";
CREATE TRIGGER "serviceVisit_change_single_booking_guard"
  BEFORE UPDATE OF status ON public."serviceVisit" FOR EACH ROW
  WHEN (OLD.status='Scheduled' AND NEW.status='Cancelled')
  EXECUTE FUNCTION public.service_visit_change_single_booking_guard();

-- A direct visit transition must not strand an accepted customer request
-- behind a still-pending approval. Carbon's decision changes both in one
-- transaction, so verify the final state at commit.
CREATE OR REPLACE FUNCTION public.service_visit_change_no_orphaned_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF current_setting('app.backup_load',true)='on' THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF EXISTS (SELECT 1 FROM "serviceVisitRequest" r JOIN "approvalRequest" a
      ON a.id=r."changeApprovalId" AND a."companyId"=r."companyId" AND a.status='Pending'
    JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
    WHERE r."companyId"=NEW."companyId" AND r.status='accepted'
      AND (r."resultVisitId"=NEW.id OR (r."requestType"='reschedule' AND b."serviceVisitId"=NEW.id))) THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_PENDING' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_change_no_orphaned_approval" ON public."serviceVisit";
CREATE CONSTRAINT TRIGGER "serviceVisit_change_no_orphaned_approval"
  AFTER UPDATE OF status ON public."serviceVisit" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.service_visit_change_no_orphaned_approval();

CREATE OR REPLACE FUNCTION public.service_visit_change_approval_binding_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF OLD."changeApprovalId" IS NOT NULL AND (
      NEW."changeApprovalId" IS DISTINCT FROM OLD."changeApprovalId"
      OR NEW."changeApprovalBookingVersion" IS DISTINCT FROM OLD."changeApprovalBookingVersion"
      OR NEW."targetReservationId" IS DISTINCT FROM OLD."targetReservationId"
      OR NEW."resultVisitId" IS DISTINCT FROM OLD."resultVisitId"
      OR NEW."requestType" IS DISTINCT FROM OLD."requestType") THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD."changeApprovalId" IS NULL AND NEW."changeApprovalId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."approvalRequest" a
    JOIN public."serviceVisitReservation" b ON b."companyId"=a."companyId" AND b.id=NEW."targetReservationId"
    JOIN public."serviceVisit" original ON original.id=b."serviceVisitId" AND original."companyId"=b."companyId"
    JOIN public."serviceVisit" result ON result.id=NEW."resultVisitId" AND result."companyId"=b."companyId"
    WHERE a.id=NEW."changeApprovalId" AND a."companyId"=NEW."companyId" AND a."documentType"='serviceVisit'
      AND a.status='Pending' AND b.status IN ('scheduled','dispatched') AND b.version=NEW."changeApprovalBookingVersion"
      AND original."customerId"=NEW."customerId" AND original.status='Scheduled' AND NEW.status='accepted'
      AND ((NEW."requestType"='cancellation' AND a."documentId"=original.id AND result.id=original.id)
        OR (NEW."requestType"='reschedule' AND a."documentId"=result.id AND result."rescheduledFromId"=original.id
          AND result."customerId"=original."customerId" AND result.status='Pending'
          AND EXISTS (SELECT 1 FROM public."serviceVisitReservation" replacement
            WHERE replacement."companyId"=b."companyId" AND replacement."serviceVisitId"=result.id
              AND replacement.integration=b.integration AND replacement."replacesExternalId"=b."externalId"
              AND replacement.status='tentative')))
  ) THEN RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_INVALID' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitRequest_changeApproval_guard" ON public."serviceVisitRequest";
CREATE TRIGGER "serviceVisitRequest_changeApproval_guard"
  BEFORE UPDATE OF "changeApprovalId", "changeApprovalBookingVersion", "targetReservationId", "resultVisitId", "requestType"
  ON public."serviceVisitRequest" FOR EACH ROW EXECUTE FUNCTION public.service_visit_change_approval_binding_guard();

CREATE OR REPLACE FUNCTION public.service_visit_change_approval_decided()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public."serviceVisitRequest"%ROWTYPE; b public."serviceVisitReservation"%ROWTYPE;
  original_status public."serviceVisitStatus"; result_status public."serviceVisitStatus";
  replacement_status text; replacement_count integer; next_status public."serviceVisitRequestStatus";
  actor text; operation text; new_version integer; cmd_id text; event_id text;
BEGIN
  IF current_setting('app.backup_load',true)='on' OR OLD.status <> 'Pending' OR NEW.status=OLD.status THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public."serviceVisitRequest" WHERE "companyId"=NEW."companyId" AND "changeApprovalId"=NEW.id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF r.status <> 'accepted' OR NEW.status NOT IN ('Approved','Rejected','Cancelled')
    OR (NEW.status IN ('Approved','Rejected') AND NEW."decisionBy" IS NULL)
    OR (NEW.status='Rejected' AND NULLIF(btrim(NEW."decisionNotes"),'') IS NULL)
    OR (NEW.status='Cancelled' AND r."requestType" <> 'reschedule') THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_DECISION_INVALID' USING ERRCODE='23514';
  END IF;
  SELECT * INTO b FROM public."serviceVisitReservation" WHERE id=r."targetReservationId" AND "companyId"=r."companyId" FOR UPDATE;
  SELECT status INTO original_status FROM public."serviceVisit" WHERE id=b."serviceVisitId" AND "companyId"=b."companyId" FOR SHARE;
  SELECT status INTO result_status FROM public."serviceVisit" WHERE id=r."resultVisitId" AND "companyId"=r."companyId" FOR SHARE;
  IF r."requestType"='cancellation' THEN
    IF b.id IS NULL OR b."serviceVisitId" <> NEW."documentId" OR
      (NEW.status='Approved' AND (original_status IS DISTINCT FROM 'Cancelled' OR b.status IS DISTINCT FROM 'cancelled' OR b.version <> r."changeApprovalBookingVersion"+1)) OR
      (NEW.status='Rejected' AND (original_status IS DISTINCT FROM 'Scheduled' OR COALESCE(b.status NOT IN ('scheduled','dispatched'),true) OR b.version <> r."changeApprovalBookingVersion")) THEN
      RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_BOOKING_CHANGED' USING ERRCODE='40001';
    END IF;
  ELSIF r."requestType"='reschedule' THEN
    SELECT count(*),min(replacement.status) INTO replacement_count,replacement_status FROM public."serviceVisitReservation" replacement
      WHERE replacement."companyId"=b."companyId" AND replacement."serviceVisitId"=r."resultVisitId"
        AND replacement.integration=b.integration AND replacement."replacesExternalId"=b."externalId";
    IF b.id IS NULL OR replacement_count <> 1 OR r."resultVisitId" IS DISTINCT FROM NEW."documentId" OR
      (NEW.status='Approved' AND (original_status IS DISTINCT FROM 'Cancelled' OR b.status IS DISTINCT FROM 'rescheduled'
        OR b.version <> r."changeApprovalBookingVersion"+1 OR result_status IS DISTINCT FROM 'Scheduled' OR replacement_status IS DISTINCT FROM 'scheduled')) OR
      (NEW.status IN ('Rejected','Cancelled') AND (original_status IS DISTINCT FROM 'Scheduled' OR COALESCE(b.status NOT IN ('scheduled','dispatched'),true)
        OR b.version <> r."changeApprovalBookingVersion" OR result_status IS DISTINCT FROM 'Cancelled'
        OR replacement_status IS DISTINCT FROM CASE WHEN NEW.status='Cancelled' THEN 'expired' ELSE 'cancelled' END)) THEN
      RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_BOOKING_CHANGED' USING ERRCODE='40001';
    END IF;
  ELSE RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_INVALID' USING ERRCODE='23514'; END IF;
  next_status := CASE NEW.status WHEN 'Approved' THEN 'converted' WHEN 'Rejected' THEN 'rejected' ELSE 'expired' END;
  actor := COALESCE(NEW."decisionBy",NEW."updatedBy",'system');
  operation := r."requestType" || '_approval_decided';
  UPDATE public."serviceVisitRequest" SET status=next_status,version=version+1,reason=NEW."decisionNotes",
    "updatedBy"=actor,"updatedAt"=now() WHERE id=r.id AND "companyId"=r."companyId" RETURNING version INTO new_version;
  INSERT INTO public."serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
    VALUES (r."companyId",r.id,CASE WHEN actor='system' THEN 'system' ELSE 'employee' END,actor,operation,NEW.id,
      jsonb_build_object('approvalId',NEW.id,'decision',NEW.status),jsonb_build_object('requestId',r.id,'version',new_version,'status',next_status),actor) RETURNING id INTO cmd_id;
  INSERT INTO public."serviceVisitRequestEvent" ("companyId","requestId","commandId","eventType","fromStatus","toStatus",version,"createdBy")
    VALUES (r."companyId",r.id,cmd_id,operation,r.status,next_status,new_version,actor) RETURNING id INTO event_id;
  INSERT INTO public."serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
    VALUES (r."companyId",event_id,r."requesterType",r."requesterId",actor);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "approvalRequest_serviceVisitChange_decided" ON public."approvalRequest";
CREATE CONSTRAINT TRIGGER "approvalRequest_serviceVisitChange_decided"
  AFTER UPDATE OF status ON public."approvalRequest" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (OLD."documentType"='serviceVisit' AND OLD.status='Pending' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.service_visit_change_approval_decided();

-- Expiry keeps the original booking and resolves the pending change.
CREATE OR REPLACE FUNCTION service_visit_expire_hold(p_company_id text, p_reservation_id text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_visit_id text; v_approval_id text; v_request_id text; v_request_status "serviceVisitRequestStatus";
  v_request_version integer; v_request_type text; v_recipient_type text; v_recipient_id text; v_command_id text; v_event_id text;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'service_visit_expire_hold is service only' USING ERRCODE = '42501';
  END IF;
  SELECT r."serviceVisitId", a.id INTO v_visit_id, v_approval_id
  FROM "serviceVisitReservation" r JOIN "approvalRequest" a
    ON a."companyId" = r."companyId" AND a."documentId" = r."serviceVisitId"
      AND a."documentType" = 'serviceVisit' AND a.status = 'Pending'
  WHERE r."companyId" = p_company_id AND r.id = p_reservation_id
    AND r.status = 'tentative' AND r."holdExpiresAt" <= clock_timestamp();
  IF v_approval_id IS NULL THEN RETURN 'skipped'; END IF;

  PERFORM id FROM "approvalRequest" WHERE id = v_approval_id AND "companyId" = p_company_id
    AND status = 'Pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  PERFORM id FROM "serviceVisit" WHERE id = v_visit_id AND "companyId" = p_company_id
    AND status = 'Pending' FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  PERFORM id FROM "serviceVisitReservation" WHERE id = p_reservation_id AND "companyId" = p_company_id
    AND "serviceVisitId" = v_visit_id AND status = 'tentative' AND "holdExpiresAt" <= clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RETURN 'skipped'; END IF;
  SELECT id, status, version, "requestType", "requesterType", "requesterId"
    INTO v_request_id, v_request_status, v_request_version, v_request_type, v_recipient_type, v_recipient_id
    FROM "serviceVisitRequest" WHERE "companyId" = p_company_id AND "resultVisitId" = v_visit_id
      AND "requestType" IN ('initial', 'reschedule') FOR UPDATE;
  IF v_request_id IS NULL THEN RETURN 'unreconciled'; END IF;

  UPDATE "approvalRequest" SET status = 'Cancelled', "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = v_approval_id AND "companyId" = p_company_id AND status = 'Pending';
  UPDATE "serviceVisitReservation" SET status = 'expired', version = version + 1, "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = p_reservation_id AND "companyId" = p_company_id AND status = 'tentative';
  UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Reservation hold expired', "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = v_visit_id AND "companyId" = p_company_id AND status = 'Pending';

  -- The deferred approval trigger resolves reschedule expiry and its notice.
  IF v_request_type = 'reschedule' THEN RETURN 'expired'; END IF;

  INSERT INTO "serviceVisitRequestCommand" ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
    VALUES (p_company_id, v_request_id, 'system', 'system', 'expire', p_reservation_id,
      jsonb_build_object('reservationId', p_reservation_id), jsonb_build_object('reservationId', p_reservation_id), 'system')
    RETURNING id INTO v_command_id;
  INSERT INTO "serviceVisitRequestEvent" ("companyId", "requestId", "commandId", "eventType", "fromStatus", "toStatus", version, "createdBy")
    VALUES (p_company_id, v_request_id, v_command_id, 'reservation_expired', v_request_status, v_request_status, v_request_version, 'system')
    RETURNING id INTO v_event_id;
  INSERT INTO "serviceVisitRequestDelivery" ("companyId", "eventId", "recipientType", "recipientId", "createdBy")
    VALUES (p_company_id, v_event_id, v_recipient_type, v_recipient_id, 'system');
  RETURN 'expired';
END;
$$;
