-- SPDX-License-Identifier: AGPL-3.0-only
-- Do not infer the order of historical events. New inserts serialize on the
-- visit row, so their sequence follows the actual transition order even when
-- transactions began in the opposite order or share the same NOW().
ALTER TABLE public."serviceVisitEvent"
  ADD COLUMN IF NOT EXISTS "sequence" BIGINT CHECK ("sequence" > 0);

CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitEvent_visit_sequence_key"
  ON public."serviceVisitEvent" ("companyId", "serviceVisitId", "sequence")
  WHERE "sequence" IS NOT NULL;

CREATE OR REPLACE FUNCTION public.service_visit_event_sequence()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN RETURN NEW; END IF;
  PERFORM 1 FROM "serviceVisit"
    WHERE id = NEW."serviceVisitId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VISIT_NOT_FOUND' USING ERRCODE = '23503';
  END IF;
  SELECT COALESCE(MAX("sequence"), 0) + 1 INTO NEW."sequence"
    FROM "serviceVisitEvent"
    WHERE "companyId" = NEW."companyId" AND "serviceVisitId" = NEW."serviceVisitId";
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.service_visit_event_sequence() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS "serviceVisitEvent_sequence" ON public."serviceVisitEvent";
CREATE TRIGGER "serviceVisitEvent_sequence"
  BEFORE INSERT ON public."serviceVisitEvent"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_event_sequence();
