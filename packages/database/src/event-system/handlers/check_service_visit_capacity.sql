CREATE OR REPLACE FUNCTION public.check_service_visit_capacity()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE companies TEXT[];
BEGIN
  -- Restores load an already reconciled snapshot and validate separately.
  IF current_setting('app.backup_load', true) = 'on' THEN RETURN NULL; END IF;

  IF TG_TABLE_NAME = 'membership' THEN
    IF TG_OP = 'INSERT' THEN
      SELECT array_agg(DISTINCT g."companyId" ORDER BY g."companyId") INTO companies
      FROM batched_new n JOIN "group" g ON g.id = n."groupId" WHERE g."companyId" IS NOT NULL;
    ELSIF TG_OP = 'DELETE' THEN
      SELECT array_agg(DISTINCT g."companyId" ORDER BY g."companyId") INTO companies
      FROM batched_old o JOIN "group" g ON g.id = o."groupId" WHERE g."companyId" IS NOT NULL;
    ELSE
      SELECT array_agg(DISTINCT g."companyId" ORDER BY g."companyId") INTO companies
      FROM (SELECT "groupId" FROM batched_new UNION SELECT "groupId" FROM batched_old) touched
      JOIN "group" g ON g.id = touched."groupId" WHERE g."companyId" IS NOT NULL;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    SELECT array_agg(DISTINCT "companyId" ORDER BY "companyId") INTO companies FROM batched_new WHERE "companyId" IS NOT NULL;
  ELSIF TG_OP = 'DELETE' THEN
    SELECT array_agg(DISTINCT "companyId" ORDER BY "companyId") INTO companies FROM batched_old WHERE "companyId" IS NOT NULL;
  ELSE
    SELECT array_agg(DISTINCT "companyId" ORDER BY "companyId") INTO companies
    FROM (SELECT "companyId" FROM batched_new UNION SELECT "companyId" FROM batched_old) touched WHERE "companyId" IS NOT NULL;
  END IF;

  IF TG_TABLE_NAME = 'serviceVisitSlotConfiguration' AND TG_OP = 'DELETE' THEN
    PERFORM service_visit_assert_slot_config_deletion(c."companyId", c.timezone) FROM batched_old c;
  END IF;
  PERFORM service_visit_assert_crew_scope(company_id)
    FROM unnest(COALESCE(companies, ARRAY[]::text[])) WITH ORDINALITY AS c(company_id, position)
    WHERE service_visit_capacity_company_exists(company_id)
    ORDER BY position;
  PERFORM service_visit_assert_company_capacity(company_id)
    FROM unnest(COALESCE(companies, ARRAY[]::text[])) WITH ORDINALITY AS c(company_id, position)
    WHERE service_visit_capacity_company_exists(company_id)
    ORDER BY position;
  RETURN NULL;
END;
$$;
