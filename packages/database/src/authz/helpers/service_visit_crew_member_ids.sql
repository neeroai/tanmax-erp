-- Resolve Carbon's nested employee groups consistently for visits. `UNION`
-- makes cycles finite; identity groups represent their user even though they
-- intentionally have no companyId.
CREATE OR REPLACE FUNCTION public.service_visit_crew_member_ids(p_company_id text, p_crew_id text)
RETURNS SETOF text LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $function$
DECLARE v_root text; v_unsafe boolean;
BEGIN
  PERFORM assert_company_access(p_company_id);
  SELECT c."groupId" INTO v_root FROM crew c
    WHERE c.id=p_crew_id AND c."companyId"=p_company_id;
  IF NOT FOUND OR v_root IS NULL THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM "group" g WHERE g.id=v_root AND g."companyId"=p_company_id) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_CREW_SCOPE: crew group is not in the company' USING ERRCODE='23514';
  END IF;

  -- A foreign child is not silently ignored: that would make a busy person
  -- disappear from capacity checks. Company administrators must reconcile it.
  WITH RECURSIVE nested(id) AS (
    SELECT v_root
    UNION
    SELECT child.id FROM nested parent JOIN "group" owner ON owner.id=parent.id AND owner."companyId"=p_company_id
      JOIN membership edge ON edge."groupId"=parent.id
      JOIN "group" child ON child.id=edge."memberGroupId"
      WHERE child."companyId"=p_company_id OR (child."companyId" IS NULL AND child."isIdentityGroup")
  ) SELECT EXISTS (
    SELECT 1 FROM nested parent JOIN "group" owner ON owner.id=parent.id AND owner."companyId"=p_company_id
      JOIN membership edge ON edge."groupId"=parent.id
      JOIN "group" child ON child.id=edge."memberGroupId"
    WHERE child."companyId" IS DISTINCT FROM p_company_id
      AND NOT (child."companyId" IS NULL AND child."isIdentityGroup")
  ) INTO v_unsafe;
  IF v_unsafe THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_CREW_SCOPE: a nested group is outside the company' USING ERRCODE='23514';
  END IF;

  RETURN QUERY
  WITH RECURSIVE nested(id) AS (
    SELECT v_root
    UNION
    SELECT child.id FROM nested parent JOIN "group" owner ON owner.id=parent.id AND owner."companyId"=p_company_id
      JOIN membership edge ON edge."groupId"=parent.id
      JOIN "group" child ON child.id=edge."memberGroupId"
      WHERE child."companyId"=p_company_id OR (child."companyId" IS NULL AND child."isIdentityGroup")
  ), people(id) AS (
    SELECT m."memberUserId" FROM nested g JOIN "group" owner ON owner.id=g.id AND owner."companyId"=p_company_id
      JOIN membership m ON m."groupId"=g.id WHERE m."memberUserId" IS NOT NULL
    UNION
    SELECT g.id FROM nested n JOIN "group" g ON g.id=n.id WHERE g."companyId" IS NULL AND g."isIdentityGroup"
  ) SELECT p.id FROM people p;
END;
$function$;
