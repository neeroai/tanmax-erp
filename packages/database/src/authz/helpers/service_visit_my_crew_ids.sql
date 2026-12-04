-- Field clients may ask only for their own crews; the membership closure is
-- tenant-scoped and never returns another person's identity.
CREATE OR REPLACE FUNCTION public.service_visit_my_crew_ids(p_company_id text)
RETURNS TABLE ("crewId" text) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $function$
DECLARE v_user text := auth.uid()::text;
BEGIN
  PERFORM assert_company_access(p_company_id);
  IF v_user IS NULL OR NOT (p_company_id = ANY (get_companies_with_employee_role())) THEN
    RAISE EXCEPTION 'A company employee is required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY SELECT c.id FROM crew c WHERE c."companyId"=p_company_id AND c.active
    AND v_user IN (SELECT public.service_visit_crew_member_ids(p_company_id, c.id)) ORDER BY c.id;
END;
$function$;
