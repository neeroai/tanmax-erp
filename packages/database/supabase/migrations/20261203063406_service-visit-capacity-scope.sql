-- A capacity trigger cannot use the caller's company SELECT policy to decide
-- whether to enforce capacity: visibility is not proof the company is gone.
CREATE OR REPLACE FUNCTION service_visit_capacity_company_exists(p_company_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(p_company_id);
  RETURN EXISTS (SELECT 1 FROM company WHERE id = p_company_id);
END;
$$;

CREATE OR REPLACE FUNCTION service_visit_assert_crew_scope(p_company_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(p_company_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || p_company_id, 0));
  IF NOT EXISTS (SELECT 1 FROM "serviceVisitSlotConfiguration" WHERE "companyId" = p_company_id) THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM crew c LEFT JOIN "group" g ON g.id = c."groupId"
    WHERE c."companyId" = p_company_id AND c."groupId" IS NOT NULL
      AND g."companyId" IS DISTINCT FROM p_company_id
  ) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_CREW_SCOPE: crew group is not in the company' USING ERRCODE = '23514';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION service_visit_assert_slot_config_deletion(p_company_id text, p_timezone text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(p_company_id);
  IF NOT EXISTS (SELECT 1 FROM company WHERE id = p_company_id) THEN RETURN; END IF;
  IF EXISTS (
    SELECT 1 FROM "serviceVisit" v WHERE v."companyId" = p_company_id AND v."crewId" IS NOT NULL
      AND v.status NOT IN ('Cancelled', 'Not Done') AND v."visitDate" >= (clock_timestamp() AT TIME ZONE p_timezone)::date
  ) OR EXISTS (
    SELECT 1 FROM "serviceVisitReservationResource" x WHERE x."companyId" = p_company_id
      AND x."blocksCapacity" AND x."endsAt" > clock_timestamp()
  ) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_CONFIG_IN_USE: active visits use this configuration' USING ERRCODE = '23514';
  END IF;
END;
$$;
