-- SPDX-License-Identifier: AGPL-3.0-only
-- Serialize Storage evidence writes with crew membership and employee revocation.
CREATE OR REPLACE FUNCTION public.service_visit_storage_lifecycle_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old_bucket text;
  v_old_visit text;
  v_new_bucket text;
  v_new_visit text;
  v_row record;
  v_company text;
  v_actor text := auth.uid()::text;
  v_found integer := 0;
  v_expected integer;
  v_authenticated boolean := current_setting('role', true) = 'authenticated';
BEGIN
  -- Backup restores and other trusted service writers use their own boundary.
  IF current_setting('role', true) = 'service_role' OR auth.role() = 'service_role' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP <> 'INSERT' AND starts_with(OLD.name, OLD.bucket_id || '/service-visit/') THEN
    v_old_bucket := OLD.bucket_id;
    v_old_visit := split_part(OLD.name, '/', 3);
  END IF;
  IF TG_OP <> 'DELETE' AND starts_with(NEW.name, NEW.bucket_id || '/service-visit/') THEN
    v_new_bucket := NEW.bucket_id;
    v_new_visit := split_part(NEW.name, '/', 3);
  END IF;
  v_expected := CASE WHEN v_old_visit IS NULL THEN 0 ELSE 1 END
    + CASE WHEN v_new_visit IS NULL OR (v_new_bucket = v_old_bucket AND v_new_visit = v_old_visit)
      THEN 0 ELSE 1 END;

  -- Match the field operation's user -> employee -> company membership -> visit order.
  IF v_authenticated AND v_expected > 0 THEN
    PERFORM 1 FROM "user" u WHERE u.id=v_actor AND u.active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_ACTOR_INACTIVE' USING ERRCODE='42501'; END IF;
    FOR v_company IN SELECT DISTINCT company FROM (VALUES (v_old_bucket),(v_new_bucket)) x(company)
      WHERE company IS NOT NULL ORDER BY company
    LOOP
      PERFORM 1 FROM employee e WHERE e.id=v_actor AND e."companyId"=v_company AND e.active FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_ACTOR_INACTIVE' USING ERRCODE='42501'; END IF;
      PERFORM 1 FROM "userToCompany" u WHERE u."userId"=v_actor AND u."companyId"=v_company AND u.role='employee' FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_ACTOR_INACTIVE' USING ERRCODE='42501'; END IF;
    END LOOP;
  END IF;
  FOR v_row IN
    SELECT v.status, v."companyId", v."crewId" FROM "serviceVisit" v
    WHERE (v."companyId" = v_old_bucket AND v.id = v_old_visit)
       OR (v."companyId" = v_new_bucket AND v.id = v_new_visit)
    ORDER BY v."companyId", v.id FOR UPDATE
  LOOP
    v_found := v_found + 1;
    IF v_row.status <> 'In Progress' THEN
      RAISE EXCEPTION 'VISIT_CLOSED: evidence can change only while work is in progress' USING ERRCODE='42501';
    END IF;
    IF v_authenticated THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || v_row."companyId", 0));
      IF NOT COALESCE(public.service_visit_is_crew_member(v_row."companyId", v_row."crewId"), false)
         AND NOT COALESCE(util.access_level(v_actor,NULL,v_row."companyId",'service.visits') >= 'Edit'::"permissionLevel", false)
      THEN
        RAISE EXCEPTION 'VISIT_ACTOR_UNASSIGNED: evidence requires current authorization' USING ERRCODE='42501';
      END IF;
    END IF;
  END LOOP;
  IF v_found <> v_expected THEN
    RAISE EXCEPTION 'VISIT_NOT_FOUND: evidence needs its own company visit' USING ERRCODE='42501';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
