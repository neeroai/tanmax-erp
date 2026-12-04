-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- These rules apply to every writer, including direct PostgREST updates. Keep
-- backup loads separate: they restore historical states rather than perform a
-- new field action or review.
CREATE OR REPLACE FUNCTION service_visit_field_review_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_actor text;
  v_type text;
  v_claim_user text := auth.uid()::text;
BEGIN
  IF OLD.status = 'In Progress' AND NEW.status = 'To Validate'
     AND OLD."arrivedAt" IS NULL THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: arrival must be recorded before finishing' USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'To Validate' AND NEW.status IN ('Completed', 'In Progress') THEN
    -- A user with direct table access cannot impersonate a different reviewer
    -- by choosing updatedBy or validatedBy. Service operations use a service role
    -- and pass the audited user in updatedBy.
    IF auth.role() = 'authenticated' AND
       (v_claim_user IS NULL OR NEW."updatedBy" IS DISTINCT FROM v_claim_user) THEN
      RAISE EXCEPTION 'VISIT_NOT_VALIDATED: reviewer identity does not match the session' USING ERRCODE = '23514';
    END IF;
    v_actor := COALESCE(v_claim_user, NEW."updatedBy");
    IF v_actor IS NULL OR
       (NEW.status = 'Completed' AND NEW."validatedBy" IS DISTINCT FROM v_actor) THEN
      RAISE EXCEPTION 'VISIT_NOT_VALIDATED: a review needs its authenticated reviewer' USING ERRCODE = '23514';
    END IF;
    IF OLD."crewId" IS DISTINCT FROM NEW."crewId" THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: the crew cannot change during a review' USING ERRCODE = '23514';
    END IF;

    -- Lock the employee before taking the capacity lock: changing an employee's
    -- type can itself update memberships, which acquire that capacity lock.
    SELECT e."employeeTypeId" INTO v_type FROM employee e
      WHERE e.id=v_actor AND e."companyId"=NEW."companyId" AND e.active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_REVIEWER_ROLE: an active administrator must review' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM "employeeType" t WHERE t.id=v_type AND t."companyId"=NEW."companyId" AND t."systemType"='Admin' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_REVIEWER_ROLE: an active administrator must review' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM "userToCompany" u WHERE u."userId"=v_actor AND u."companyId"=NEW."companyId" AND u.role='employee' FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_REVIEWER_ROLE: an active administrator must review' USING ERRCODE='23514';
    END IF;

    -- Membership and crew writes acquire the same company lock before their
    -- statement returns. Check membership after acquiring it, not from a stale
    -- service-layer read.
    PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || NEW."companyId", 0));
    IF v_actor IN (SELECT public.service_visit_crew_member_ids(NEW."companyId", OLD."crewId")) THEN
      RAISE EXCEPTION 'VISIT_OWN_CREW: nobody reviews the visit of their own crew' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_field_review_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_field_review_guard"
  BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW
  WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_field_review_guard();
