-- SPDX-License-Identifier: AGPL-3.0-only
-- Inactive references remain valid history but cannot be newly assigned.
CREATE OR REPLACE FUNCTION service_visit_active_references_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP='INSERT' OR NEW."visitTypeId" IS DISTINCT FROM OLD."visitTypeId"
     OR NEW."companyId" IS DISTINCT FROM OLD."companyId" THEN
    PERFORM 1 FROM "serviceVisitType" t WHERE t.id=NEW."visitTypeId"
      AND t."companyId"=NEW."companyId" AND t.active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_TYPE_INACTIVE: the visit type is unavailable' USING ERRCODE='23514';
    END IF;
  END IF;
  IF NEW."crewId" IS NOT NULL AND (TG_OP='INSERT' OR NEW."crewId" IS DISTINCT FROM OLD."crewId"
     OR NEW."companyId" IS DISTINCT FROM OLD."companyId") THEN
    PERFORM 1 FROM crew c WHERE c.id=NEW."crewId" AND c."companyId"=NEW."companyId" AND c.active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_CREW_INACTIVE: the crew is unavailable' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_01_active_references_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_01_active_references_guard"
  BEFORE INSERT OR UPDATE OF "visitTypeId", "crewId", "companyId" ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_active_references_guard();
