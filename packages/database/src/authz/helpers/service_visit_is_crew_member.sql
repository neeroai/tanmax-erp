CREATE OR REPLACE FUNCTION public.service_visit_is_crew_member(p_company_id text, p_crew_id text)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public AS $function$
BEGIN
  -- Used inside RLS policies. Do not expose a membership oracle as an RPC.
  IF current_setting('request.path', true) ~* '/rpc/service_visit_is_crew_member/*$' THEN
    RAISE EXCEPTION 'service_visit_is_crew_member cannot be called through the API'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN p_company_id = ANY (get_companies_with_employee_role()) AND EXISTS (
    SELECT 1 FROM crew c
    WHERE c.id = p_crew_id AND c."companyId" = p_company_id AND c.active
      AND auth.uid()::text IN (SELECT public.service_visit_crew_member_ids(p_company_id, p_crew_id))
  );
END;
$function$;
