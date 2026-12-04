-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Only newly created Carbon visits have a known creation-time location. Existing
-- rows stay NULL: today's address is not evidence of their historical address.
ALTER TABLE "serviceVisit" ADD COLUMN IF NOT EXISTS "locationSnapshot" jsonb;
DO $$ BEGIN
  ALTER TABLE "serviceVisit" ADD CONSTRAINT "serviceVisit_locationSnapshot_object"
    CHECK ("locationSnapshot" IS NULL OR jsonb_typeof("locationSnapshot") = 'object');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION public.service_visit_location_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW."locationSnapshot" IS NOT NULL THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: the location snapshot is derived' USING ERRCODE = '23514';
    END IF;
    IF NEW."customerLocationId" IS NOT NULL THEN
      SELECT jsonb_build_object(
        'name', l.name,
        'addressLine1', a."addressLine1", 'addressLine2', a."addressLine2",
        'city', a.city, 'stateProvince', a."stateProvince", 'postalCode', a."postalCode",
        'countryCode', a."countryCode"
      ) INTO NEW."locationSnapshot"
      FROM "customerLocation" l JOIN address a ON a.id = l."addressId" AND a."companyId" = l."companyId"
      WHERE l.id = NEW."customerLocationId" AND l."companyId" = NEW."companyId"
        AND l."customerId" = NEW."customerId"
      FOR SHARE OF l, a;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'VISIT_TRANSITION: the customer location is unavailable' USING ERRCODE = '23514';
      END IF;
    END IF;
  ELSIF NEW."locationSnapshot" IS DISTINCT FROM OLD."locationSnapshot" THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the location snapshot is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_location_snapshot" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_location_snapshot" BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_location_snapshot();
