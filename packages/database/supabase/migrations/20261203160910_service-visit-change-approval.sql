-- A customer cancellation and the Carbon approval decision are different
-- records. The binding is service-only through the existing request table.
ALTER TABLE public."serviceVisitRequest" DROP CONSTRAINT IF EXISTS "serviceVisitRequest_changeApproval_fkey";
ALTER TABLE public."serviceVisitRequest" DROP CONSTRAINT IF EXISTS "serviceVisitRequest_changeApproval_check";
ALTER TABLE public."serviceVisitRequest"
  ADD COLUMN IF NOT EXISTS "changeApprovalId" text,
  ADD COLUMN IF NOT EXISTS "changeApprovalBookingVersion" integer,
  ADD CONSTRAINT "serviceVisitRequest_changeApproval_fkey"
    FOREIGN KEY ("changeApprovalId", "companyId") REFERENCES public."approvalRequest" (id, "companyId") ON DELETE NO ACTION
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "serviceVisitRequest_changeApproval_check"
    CHECK (("changeApprovalId" IS NULL AND "changeApprovalBookingVersion" IS NULL)
      OR ("changeApprovalId" IS NOT NULL AND "changeApprovalBookingVersion" IS NOT NULL
        AND "changeApprovalBookingVersion" >= 0 AND "requestType" = 'cancellation'));

CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitRequest_changeApproval_key"
  ON public."serviceVisitRequest" ("companyId", "changeApprovalId") WHERE "changeApprovalId" IS NOT NULL;

-- Lock the visit before publishing the pending approval's unique index entry.
-- The existing after-insert guard remains as a second state check.
DROP TRIGGER IF EXISTS "approvalRequest_visit_before_insert_guard" ON public."approvalRequest";
CREATE TRIGGER "approvalRequest_visit_before_insert_guard"
  BEFORE INSERT ON public."approvalRequest" FOR EACH ROW
  WHEN (NEW."documentType"='serviceVisit' AND NEW.status='Pending'
    AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_approval_insert_guard();

CREATE OR REPLACE FUNCTION public.service_visit_change_approval_binding_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF OLD."changeApprovalId" IS NOT NULL AND (
      NEW."changeApprovalId" IS DISTINCT FROM OLD."changeApprovalId"
      OR NEW."changeApprovalBookingVersion" IS DISTINCT FROM OLD."changeApprovalBookingVersion"
      OR NEW."targetReservationId" IS DISTINCT FROM OLD."targetReservationId"
      OR NEW."requestType" IS DISTINCT FROM OLD."requestType") THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  IF OLD."changeApprovalId" IS NULL AND NEW."changeApprovalId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."approvalRequest" a JOIN public."serviceVisitReservation" b
      ON b."companyId" = a."companyId" AND b."serviceVisitId" = a."documentId"
    JOIN public."serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
    WHERE a.id=NEW."changeApprovalId" AND a."companyId"=NEW."companyId"
      AND a."documentType"='serviceVisit' AND a.status='Pending' AND b.id=NEW."targetReservationId"
      AND b.status IN ('scheduled','dispatched') AND b.version=NEW."changeApprovalBookingVersion"
      AND v."customerId"=NEW."customerId" AND v.status='Scheduled' AND NEW.status='accepted'
  ) THEN RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_INVALID' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitRequest_changeApproval_guard" ON public."serviceVisitRequest";
CREATE TRIGGER "serviceVisitRequest_changeApproval_guard"
  BEFORE UPDATE OF "changeApprovalId", "changeApprovalBookingVersion", "targetReservationId", "requestType"
  ON public."serviceVisitRequest" FOR EACH ROW EXECUTE FUNCTION public.service_visit_change_approval_binding_guard();

CREATE OR REPLACE FUNCTION public.service_visit_change_approval_identity_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' OR NOT EXISTS (
    SELECT 1 FROM public."serviceVisitRequest" r WHERE r."companyId"=OLD."companyId" AND r."changeApprovalId"=OLD.id
  ) THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(OLD."companyId");
  IF NEW."companyId" IS DISTINCT FROM OLD."companyId" OR NEW."documentType" IS DISTINCT FROM OLD."documentType"
    OR NEW."documentId" IS DISTINCT FROM OLD."documentId"
    OR (OLD.status <> 'Pending' AND NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_IMMUTABLE' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "approvalRequest_serviceVisitChange_identity" ON public."approvalRequest";
CREATE TRIGGER "approvalRequest_serviceVisitChange_identity"
  BEFORE UPDATE OF "companyId", "documentType", "documentId", status ON public."approvalRequest"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_change_approval_identity_guard();

-- The approval engine moves the visit first and writes its own decision in
-- the same transaction. Reject inconsistencies and update the request there.
CREATE OR REPLACE FUNCTION public.service_visit_change_approval_decided()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r public."serviceVisitRequest"%ROWTYPE; b public."serviceVisitReservation"%ROWTYPE;
  visit_status public."serviceVisitStatus"; next_status public."serviceVisitRequestStatus";
  new_version integer; cmd_id text; event_id text;
BEGIN
  IF current_setting('app.backup_load', true) = 'on' OR OLD.status <> 'Pending' OR NEW.status = OLD.status THEN RETURN NEW; END IF;
  SELECT * INTO r FROM public."serviceVisitRequest"
    WHERE "companyId"=NEW."companyId" AND "changeApprovalId"=NEW.id FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF NEW.status NOT IN ('Approved','Rejected') OR NEW."decisionBy" IS NULL OR r.status <> 'accepted'
    OR (NEW.status = 'Rejected' AND NULLIF(btrim(NEW."decisionNotes"), '') IS NULL) THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_DECISION_INVALID' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO b FROM public."serviceVisitReservation"
    WHERE id=r."targetReservationId" AND "companyId"=r."companyId" FOR UPDATE;
  SELECT status INTO visit_status FROM public."serviceVisit"
    WHERE id=b."serviceVisitId" AND "companyId"=b."companyId" FOR SHARE;
  IF b.id IS NULL OR b."serviceVisitId" <> NEW."documentId" OR
    (NEW.status='Approved' AND (visit_status IS DISTINCT FROM 'Cancelled' OR b.status IS DISTINCT FROM 'cancelled'
       OR b.version <> r."changeApprovalBookingVersion" + 1)) OR
    (NEW.status='Rejected' AND (visit_status IS DISTINCT FROM 'Scheduled' OR COALESCE(b.status NOT IN ('scheduled','dispatched'), true)
       OR b.version <> r."changeApprovalBookingVersion")) THEN
    RAISE EXCEPTION 'VISIT_CHANGE_APPROVAL_BOOKING_CHANGED' USING ERRCODE = '40001';
  END IF;
  next_status := CASE WHEN NEW.status='Approved' THEN 'converted' ELSE 'rejected' END;
  UPDATE public."serviceVisitRequest" SET status=next_status, version=version+1,
    reason=NEW."decisionNotes", "updatedBy"=NEW."decisionBy", "updatedAt"=now()
    WHERE id=r.id AND "companyId"=r."companyId" RETURNING version INTO new_version;
  INSERT INTO public."serviceVisitRequestCommand"
    ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
    VALUES (r."companyId",r.id,'employee',NEW."decisionBy",'cancellation_approval_decided',NEW.id,
      jsonb_build_object('approvalId',NEW.id,'decision',NEW.status),
      jsonb_build_object('requestId',r.id,'version',new_version,'status',next_status),NEW."decisionBy") RETURNING id INTO cmd_id;
  INSERT INTO public."serviceVisitRequestEvent"
    ("companyId","requestId","commandId","eventType","fromStatus","toStatus",version,"createdBy")
    VALUES (r."companyId",r.id,cmd_id,'cancellation_approval_decided',r.status,next_status,new_version,NEW."decisionBy") RETURNING id INTO event_id;
  INSERT INTO public."serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
    VALUES (r."companyId",event_id,r."requesterType",r."requesterId",NEW."decisionBy");
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "approvalRequest_serviceVisitChange_decided" ON public."approvalRequest";
CREATE TRIGGER "approvalRequest_serviceVisitChange_decided"
  AFTER UPDATE OF status ON public."approvalRequest" FOR EACH ROW
  WHEN (OLD."documentType"='serviceVisit' AND OLD.status='Pending' AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.service_visit_change_approval_decided();
