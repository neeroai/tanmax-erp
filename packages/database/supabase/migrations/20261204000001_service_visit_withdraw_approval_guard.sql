-- SPDX-License-Identifier: AGPL-3.0-only
-- A visit cancellation and its approval must agree at commit. Approval
-- decisions move the visit before updating the approval, so the check must
-- be deferred; concurrent insertion locks the same visit before publishing.
CREATE OR REPLACE FUNCTION public.service_visit_no_pending_approval_after_cancel()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "serviceVisit" v WHERE v.id=NEW.id
      AND v."companyId"=NEW."companyId" AND v.status='Cancelled')
    AND EXISTS (SELECT 1 FROM "approvalRequest" a WHERE a."companyId"=NEW."companyId"
      AND a."documentType"='serviceVisit' AND a."documentId"=NEW.id AND a.status='Pending') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: a cancelled visit cannot have a pending approval' USING ERRCODE='23514';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.service_visit_no_pending_approval_after_cancel() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS "serviceVisit_no_pending_approval_after_cancel" ON public."serviceVisit";
CREATE CONSTRAINT TRIGGER "serviceVisit_no_pending_approval_after_cancel"
  AFTER UPDATE OF status ON public."serviceVisit" DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.status='Cancelled' AND OLD.status IS DISTINCT FROM NEW.status
    AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_no_pending_approval_after_cancel();
