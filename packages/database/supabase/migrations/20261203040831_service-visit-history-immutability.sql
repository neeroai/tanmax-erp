-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Closed visits keep their history. Company purge and backup restore remain
-- possible: the former removes the company first, the latter marks its wipe.
CREATE OR REPLACE FUNCTION public.service_visit_delete_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD."status" IN ('Completed', 'Cancelled', 'Not Done')
     AND current_setting('app.backup_load', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM "company" WHERE id = OLD."companyId") THEN
    RAISE EXCEPTION 'VISIT_CLOSED: a closed visit does not change' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_delete_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_delete_guard"
  BEFORE DELETE ON "serviceVisit"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delete_guard();

-- A direct delete of a log row is forbidden. A parent cascade or a restore
-- removes the row as part of replacing the complete record.
CREATE OR REPLACE FUNCTION public.service_visit_event_delete_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) IS DISTINCT FROM 'on'
     AND EXISTS (SELECT 1 FROM "serviceVisit"
       WHERE id = OLD."serviceVisitId" AND "companyId" = OLD."companyId") THEN
    RAISE EXCEPTION 'VISIT_LOG_IMMUTABLE: the log of a visit is not edited' USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitEvent_delete_guard" ON "serviceVisitEvent";
CREATE TRIGGER "serviceVisitEvent_delete_guard"
  BEFORE DELETE ON "serviceVisitEvent"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_event_delete_guard();
