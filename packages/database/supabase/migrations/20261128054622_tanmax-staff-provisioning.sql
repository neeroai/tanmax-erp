-- Tanmax (#716, PLA-E17 as amended by Javier 2026-11-28): Carbon decides nothing
-- about who is an ERP user. public.backoffice_users decides: a staff member with a
-- login (admin, executive, readonly, tecnico) is a Carbon user and, once the
-- company exists, an employee on the type of their role; anyone else is not.
-- Test: supabase/tests/tanmax-staff-provisioning.test.sql. Cached claims are
-- cleared by the job packages/jobs/src/inngest/functions/tasks/tanmax-staff-claims.ts.

-- Carbon's create_public_user made every signup (clients too) a Carbon user.
DROP TRIGGER IF EXISTS on_auth_user_created_carbon ON auth.users;

-- The one Tanmax company. Fixed, 20 characters, so the high-order group ids
-- derive from it exactly as Carbon's getGroupId does.
CREATE OR REPLACE FUNCTION public.tanmax_company_id()
RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'tnmxmexico0000000001'::text $$;

-- Role -> employee type. NULL: the role gets no ERP access (agente, unknown).
CREATE OR REPLACE FUNCTION public.tanmax_employee_type_id(p_role text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_role
    WHEN 'admin' THEN 'tnmx-type-admin'
    WHEN 'executive' THEN 'tnmx-type-admin'
    WHEN 'readonly' THEN 'tnmx-type-readonly'
    WHEN 'tecnico' THEN 'tnmx-type-tecnico'
  END
$$;

-- Every public function is an API endpoint: these write identity, so a request
-- running as anon or authenticated is refused. The backoffice_users trigger runs
-- them as their owner.
CREATE OR REPLACE FUNCTION public.tanmax_refuse_api_caller()
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'Tanmax staff access is managed by the server only'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

-- Takes a person out of the company as Carbon's deactivateEmployee does: the
-- employee and employeeJob rows stay (history points at them), the employee is
-- inactive, and the membership, group memberships and personal grants go.
CREATE OR REPLACE FUNCTION public.tanmax_revoke_staff(p_user_id text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_company text := public.tanmax_company_id();
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  UPDATE public.employee SET active = false
   WHERE id = p_user_id AND "companyId" = v_company AND active;
  DELETE FROM public.membership m USING public."group" g
   WHERE m."memberUserId" = p_user_id AND g.id = m."groupId" AND g."companyId" = v_company;
  DELETE FROM public.permission WHERE "userId" = p_user_id AND "companyId" = v_company;
  DELETE FROM public."userToCompany" WHERE "userId" = p_user_id AND "companyId" = v_company;
END;
$$;

-- Brings Carbon in line with one backoffice_users row. Idempotent. Takes the
-- columns, not the row type, and no function here declares a Tanmax table's
-- type: the functions then create on a Carbon database without the Tanmax
-- schema (CI's empty database), and only the trigger below needs the table.
CREATE OR REPLACE FUNCTION public.tanmax_sync_staff(
  p_auth_user_id uuid, p_email text, p_name text, p_role text, p_active boolean)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_user_id text := p_auth_user_id::text;
  v_type text := public.tanmax_employee_type_id(p_role);
  v_company text := public.tanmax_company_id();
  v_parts text[];
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  IF v_user_id IS NULL THEN RETURN; END IF;
  IF v_type IS NULL THEN
    PERFORM public.tanmax_revoke_staff(v_user_id);
    RETURN;
  END IF;

  -- Fail loud: another Carbon user holding this email is a data error, and
  -- Carbon's own guard would skip the person silently.
  IF EXISTS (SELECT 1 FROM public."user" WHERE email = p_email AND id <> v_user_id) THEN
    RAISE EXCEPTION 'Carbon user with email % belongs to another login', p_email;
  END IF;

  v_parts := regexp_split_to_array(btrim(coalesce(p_name, '')), '\s+');
  INSERT INTO public."user" (id, email, active, "firstName", "lastName", about)
  VALUES (v_user_id, p_email, true, coalesce(v_parts[1], ''),
          coalesce(array_to_string(v_parts[2:], ' '), ''), '')
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email, "firstName" = EXCLUDED."firstName", "lastName" = EXCLUDED."lastName";
  INSERT INTO public."userPermission" (id) VALUES (v_user_id) ON CONFLICT DO NOTHING;

  IF NOT EXISTS (SELECT 1 FROM public.company WHERE id = v_company) THEN RETURN; END IF;
  IF NOT p_active THEN
    PERFORM public.tanmax_revoke_staff(v_user_id);
    RETURN;
  END IF;

  -- backoffice_users decides: a customer or supplier account that becomes staff
  -- is an employee (one membership per user and company).
  INSERT INTO public."userToCompany" ("userId", "companyId", role)
  VALUES (v_user_id, v_company, 'employee')
  ON CONFLICT ("userId", "companyId") DO UPDATE SET role = 'employee'
    WHERE "userToCompany".role <> 'employee';
  INSERT INTO public.employee (id, "employeeTypeId", "companyId", active)
  VALUES (v_user_id, v_type, v_company, true)
  ON CONFLICT (id, "companyId") DO UPDATE
    SET "employeeTypeId" = EXCLUDED."employeeTypeId", active = true
    WHERE employee."employeeTypeId" IS DISTINCT FROM EXCLUDED."employeeTypeId" OR NOT employee.active;
  -- The type-group membership is added by Carbon's trigger on INSERT only; a
  -- reactivation (an UPDATE) restores it here.
  INSERT INTO public.membership ("groupId", "memberUserId") VALUES (v_type, v_user_id)
  ON CONFLICT ("groupId", "memberUserId") DO NOTHING;
  INSERT INTO public."employeeJob" (id, "companyId", "locationId")
  SELECT v_user_id, v_company, l.id FROM public.location l
   WHERE l."companyId" = v_company ORDER BY l."createdAt" LIMIT 1
  ON CONFLICT DO NOTHING;
END;
$$;

-- Carbon's interceptors refuse an employee type or active change made as
-- authenticated; the app writes backoffice_users with the service role, and
-- last_login (written as authenticated) does not fire this trigger.
-- The app caches each user's claims in Redis for up to an hour, which SQL
-- cannot reach: the trigger queues carbon/tanmax-staff.claims-changed (pg_net
-- sends it after commit) and the tanmax-staff-claims job clears them.
CREATE OR REPLACE FUNCTION public.tanmax_backoffice_users_sync_carbon()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_user_ids text[] := ARRAY[]::text[];
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.auth_user_id IS NOT NULL
     AND (TG_OP = 'DELETE' OR OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id) THEN
    PERFORM public.tanmax_revoke_staff(OLD.auth_user_id::text);
    v_user_ids := v_user_ids || OLD.auth_user_id::text;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM public.tanmax_sync_staff(NEW.auth_user_id, NEW.email, NEW.name, NEW.role, NEW.active);
    IF NEW.auth_user_id IS NOT NULL THEN
      v_user_ids := v_user_ids || NEW.auth_user_id::text;
    END IF;
  END IF;
  IF cardinality(v_user_ids) > 0 THEN
    PERFORM util.send_inngest_event('carbon/tanmax-staff.claims-changed',
      jsonb_build_object('userIds', to_jsonb(v_user_ids)));
  END IF;
  RETURN NULL;
END;
$$;

-- A Carbon database without the Tanmax schema (CI) has no backoffice_users.
DO $$
BEGIN
  IF to_regclass('public.backoffice_users') IS NULL THEN
    RAISE NOTICE 'public.backoffice_users does not exist: Tanmax staff provisioning not attached';
    RETURN;
  END IF;
  DROP TRIGGER IF EXISTS tanmax_sync_carbon_access ON public.backoffice_users;
  CREATE TRIGGER tanmax_sync_carbon_access
    AFTER INSERT OR DELETE OR UPDATE OF auth_user_id, role, active, email, name
    ON public.backoffice_users
    FOR EACH ROW EXECUTE FUNCTION public.tanmax_backoffice_users_sync_carbon();
END $$;

-- Carbon's user screens (Javier 2026-11-28): they keep working, but write
-- backoffice_users, which still decides. A type maps back to a role; the Admin
-- type keeps an executive an executive, since both roles map to it. The users
-- service calls these with the system connection, never through the API.
CREATE OR REPLACE FUNCTION public.tanmax_staff_role_for_type(p_type_id text, p_current text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_type_id
    WHEN 'tnmx-type-admin' THEN CASE WHEN p_current = 'executive' THEN 'executive' ELSE 'admin' END
    WHEN 'tnmx-type-readonly' THEN 'readonly'
    WHEN 'tnmx-type-tecnico' THEN 'tecnico'
  END
$$;

-- A role's other columns follow it: perfil is never a técnico's, and only an
-- admin may authorize (the table's CHECKs).
CREATE OR REPLACE FUNCTION public.tanmax_refuse_unmapped_type(p_type_id text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF public.tanmax_staff_role_for_type(p_type_id, NULL) IS NULL THEN
    RAISE EXCEPTION 'Only the Admin, Solo lectura and Técnico types are Tanmax roles'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

-- A Carbon invite: a pending (inactive) staff row; accepting it activates it.
CREATE OR REPLACE FUNCTION public.tanmax_record_staff_invite(
  p_auth_user_id uuid, p_email text, p_name text, p_type_id text)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_empresa uuid;
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  PERFORM public.tanmax_refuse_unmapped_type(p_type_id);
  SELECT id INTO v_empresa FROM empresas WHERE is_internal ORDER BY id LIMIT 1;
  IF v_empresa IS NULL THEN
    RAISE EXCEPTION 'The internal Tanmax empresa does not exist';
  END IF;
  INSERT INTO backoffice_users AS b (auth_user_id, email, name, role, active, empresa_id)
  VALUES (p_auth_user_id, lower(p_email), p_name,
          public.tanmax_staff_role_for_type(p_type_id, NULL), false, v_empresa)
  ON CONFLICT (email) DO UPDATE SET
    auth_user_id = EXCLUDED.auth_user_id,
    name = EXCLUDED.name,
    role = public.tanmax_staff_role_for_type(p_type_id, b.role),
    perfil = CASE WHEN public.tanmax_staff_role_for_type(p_type_id, b.role) = 'tecnico'
                  THEN NULL ELSE b.perfil END,
    puede_autorizar = b.puede_autorizar
                      AND public.tanmax_staff_role_for_type(p_type_id, b.role) = 'admin',
    updated_at = now();
END;
$$;

-- Accepting an invite (true) or a Carbon deactivation (false). False when the
-- person has no staff row: Carbon cannot make someone staff.
CREATE OR REPLACE FUNCTION public.tanmax_set_staff_active(p_auth_user_id uuid, p_active boolean)
RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  UPDATE backoffice_users SET active = p_active, updated_at = now()
   WHERE auth_user_id = p_auth_user_id AND role <> 'agente';
  RETURN FOUND;
END;
$$;

-- A person's employee type changed on Carbon's screen becomes their role.
CREATE OR REPLACE FUNCTION public.tanmax_set_staff_type(p_auth_user_id uuid, p_type_id text)
RETURNS boolean LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  PERFORM public.tanmax_refuse_unmapped_type(p_type_id);
  UPDATE backoffice_users AS b SET
    role = public.tanmax_staff_role_for_type(p_type_id, b.role),
    perfil = CASE WHEN public.tanmax_staff_role_for_type(p_type_id, b.role) = 'tecnico'
                  THEN NULL ELSE b.perfil END,
    puede_autorizar = b.puede_autorizar
                      AND public.tanmax_staff_role_for_type(p_type_id, b.role) = 'admin',
    updated_at = now()
   WHERE b.auth_user_id = p_auth_user_id AND b.role <> 'agente';
  RETURN FOUND;
END;
$$;

-- Seeds the identity layer of Tanmax México from the internal empresa: company
-- (MXN, Mexico City, audit log on, no labor cost rate), its group, the three
-- high-order groups, the role types and the headquarters. Idempotent: returns
-- when the company exists. No chart of accounts (Javier 2026-11-28).
-- extensions: the company triggers Carbon fires here (the search index table's
-- trigram index) resolve pg_trgm through the caller's search_path.
CREATE OR REPLACE FUNCTION public.tanmax_seed_carbon_company(p_empresa_id uuid, p_owner text)
RETURNS void LANGUAGE plpgsql SET search_path = public, extensions AS $$
DECLARE
  v_company text := public.tanmax_company_id();
  e record;
  d jsonb;
  v_group text;
  v_addr1 text;
  v_addr2 text;
  v_city text;
  v_cp text;
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  IF EXISTS (SELECT 1 FROM public.company WHERE id = v_company) THEN RETURN; END IF;

  SELECT * INTO e FROM public.empresas WHERE id = p_empresa_id AND is_internal;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'empresa % is not the internal Tanmax empresa', p_empresa_id;
  END IF;
  d := coalesce(e.domicilio, '{}'::jsonb);
  v_addr1 := nullif(concat_ws(' ', nullif(btrim(d->>'calle'), ''), nullif(btrim(d->>'numext'), '')), '');
  v_addr2 := nullif(concat_ws(', ', nullif(btrim(d->>'numint'), ''), nullif(btrim(d->>'colonia'), '')), '');
  v_city := coalesce(nullif(btrim(d->>'municipio'), ''), nullif(btrim(e.city), ''));
  v_cp := nullif(btrim(d->>'codigo_postal'), '');
  IF v_addr1 IS NULL OR v_city IS NULL OR v_cp IS NULL THEN
    RAISE EXCEPTION 'empresa % needs calle, municipio or city, and codigo_postal for the headquarters', p_empresa_id;
  END IF;

  INSERT INTO public."companyGroup" (name, "createdBy", "ownerId")
  VALUES (e.name, p_owner, p_owner) RETURNING id INTO v_group;

  -- The company triggers add companySettings, terms and the storage bucket.
  INSERT INTO public.company (id, name, "taxId", "addressLine1", "addressLine2", city,
    "stateProvince", "postalCode", "countryCode", "baseCurrencyCode", timezone,
    "auditLogEnabled", "companyGroupId")
  VALUES (v_company, e.name, e.rfc, v_addr1, v_addr2, v_city,
    nullif(btrim(d->>'estado'), ''), v_cp, 'MX', 'MXN', 'America/Mexico_City', true, v_group);

  INSERT INTO public."group" (id, name, "companyId", "isEmployeeTypeGroup", "isCustomerTypeGroup", "isSupplierTypeGroup")
  SELECT g.prefix || '-' || substr(v_company, 1, 4) || '-' || substr(v_company, 5, 4) || '-' || substr(v_company, 9, 12),
         g.name, v_company, g.emp, g.cust, g.supp
    FROM (VALUES ('00000000-0000', 'All Employees', true, false, false),
                 ('11111111-1111', 'All Customers', false, true, false),
                 ('22222222-2222', 'All Suppliers', false, false, true)) AS g(prefix, name, emp, cust, supp);

  -- The type triggers create each type's group and put it under All Employees.
  INSERT INTO public."employeeType" (id, name, "companyId", protected, "systemType") VALUES
    (public.tanmax_employee_type_id('admin'), 'Admin', v_company, true, 'Admin'),
    (public.tanmax_employee_type_id('readonly'), 'Solo lectura', v_company, true, NULL),
    (public.tanmax_employee_type_id('tecnico'), 'Técnico', v_company, true, NULL);

  -- Admin is Full with no rows. Read-only views every module; técnico edits
  -- service and timecards.
  INSERT INTO public.permission ("companyId", "employeeTypeId", module, page, level, "createdBy")
  SELECT v_company, public.tanmax_employee_type_id('readonly'), m, NULL, 'View', p_owner
    FROM unnest(enum_range(NULL::public."module")) AS m;
  INSERT INTO public.permission ("companyId", "employeeTypeId", module, page, level, "createdBy") VALUES
    (v_company, public.tanmax_employee_type_id('tecnico'), 'Service', NULL, 'Edit', p_owner),
    (v_company, public.tanmax_employee_type_id('tecnico'), 'People', 'people.timecards', 'Edit', p_owner);

  INSERT INTO public.location (name, "addressLine1", "addressLine2", city, "stateProvince",
    "postalCode", "countryCode", timezone, "companyId", "createdBy")
  VALUES ('Matriz', v_addr1, v_addr2, v_city, nullif(btrim(d->>'estado'), ''), v_cp, 'MX',
    'America/Mexico_City', v_company, p_owner);
END;
$$;

-- The cutover: identities first (the owner must be a Carbon user), then the
-- company, then every staff member's access. Run once on production at the
-- cutover; safe to run again.
CREATE OR REPLACE FUNCTION public.tanmax_carbon_cutover(p_empresa_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_owner text;
BEGIN
  PERFORM public.tanmax_refuse_api_caller();
  PERFORM public.tanmax_sync_staff(b.auth_user_id, b.email, b.name, b.role, b.active)
     FROM public.backoffice_users b WHERE b.auth_user_id IS NOT NULL;

  SELECT b.auth_user_id::text INTO v_owner FROM public.backoffice_users b
   WHERE b.role = 'admin' AND b.active AND b.auth_user_id IS NOT NULL
   ORDER BY b.created_at, b.id LIMIT 1;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'no active admin with a login to own the Tanmax company';
  END IF;

  PERFORM public.tanmax_seed_carbon_company(p_empresa_id, v_owner);
  PERFORM public.tanmax_sync_staff(b.auth_user_id, b.email, b.name, b.role, b.active)
     FROM public.backoffice_users b WHERE b.auth_user_id IS NOT NULL;
END;
$$;
