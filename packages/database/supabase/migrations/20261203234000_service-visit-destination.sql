-- SPDX-License-Identifier: AGPL-3.0-only
-- The destination entered at scheduling is a visit fact, independent of later
-- changes to the customer's master site. Historical unknowns remain NULL.
ALTER TABLE "serviceVisit" ADD COLUMN IF NOT EXISTS destination text;
DO $$ BEGIN
  ALTER TABLE "serviceVisit" ADD CONSTRAINT "serviceVisit_destination_length"
    CHECK (destination IS NULL OR length(destination) <= 2000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION public.service_visit_destination_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.destination IS DISTINCT FROM OLD.destination THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the destination is a historical fact' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "serviceVisit_destination_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_destination_guard" BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_destination_guard();
