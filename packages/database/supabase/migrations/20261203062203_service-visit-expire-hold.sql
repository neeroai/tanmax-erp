-- One initial request owns the proposed visit; its original requester is the
-- recipient of an expiry notice.
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitRequest_initial_resultVisitId_key"
  ON "serviceVisitRequest" ("companyId", "resultVisitId")
  WHERE "requestType" = 'initial' AND "resultVisitId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "serviceVisitReservation_expiring_idx"
  ON "serviceVisitReservation" ("holdExpiresAt", "companyId") WHERE status = 'tentative';

-- The scheduler calls one reservation per event. Approval and expiry serialize
-- on approvalRequest -> visit -> reservation, in the same order as Carbon.
CREATE OR REPLACE FUNCTION service_visit_expire_hold(p_company_id text, p_reservation_id text)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_visit_id text; v_approval_id text; v_request_id text; v_request_status "serviceVisitRequestStatus";
  v_request_version integer; v_recipient_type text; v_recipient_id text; v_command_id text; v_event_id text;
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
  SELECT id, status, version, "requesterType", "requesterId"
    INTO v_request_id, v_request_status, v_request_version, v_recipient_type, v_recipient_id
    FROM "serviceVisitRequest" WHERE "companyId" = p_company_id AND "resultVisitId" = v_visit_id
      AND "requestType" = 'initial' FOR UPDATE;
  IF v_request_id IS NULL THEN RETURN 'unreconciled'; END IF;

  UPDATE "approvalRequest" SET status = 'Cancelled', "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = v_approval_id AND "companyId" = p_company_id AND status = 'Pending';
  UPDATE "serviceVisitReservation" SET status = 'expired', version = version + 1, "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = p_reservation_id AND "companyId" = p_company_id AND status = 'tentative';
  UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Reservation hold expired', "updatedBy" = 'system', "updatedAt" = now()
    WHERE id = v_visit_id AND "companyId" = p_company_id AND status = 'Pending';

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
