-- Tanmax staff provisioning (#716, PLA-E17 as amended by Javier 2026-11-28):
-- public.backoffice_users decides who is an ERP user; Carbon decides nothing.
-- Run against a local database with Carbon's and Tanmax's migrations applied:
--   psql -X -v ON_ERROR_STOP=1 -f packages/database/supabase/tests/tanmax-staff-provisioning.test.sql "$DB_URL"
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.check(ok boolean, what text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', what; END IF;
  RAISE NOTICE 'ok: %', what;
END $$;

-- Fixtures: the internal Tanmax empresa and five auth users.
INSERT INTO public.empresas (id, name, rfc, city, is_internal, domicilio) VALUES
  ('3c71baa5-0000-4000-8000-00000000a716', 'TANMAX, S.A. DE C.V.', 'TAN010101AB1', 'CDMX', true,
   '{"calle":"Av. Siempre Viva","numext":"742","numint":"","colonia":"Centro","codigo_postal":"06000","estado":"CDMX","pais":"MEX"}');

INSERT INTO auth.users (id, email) VALUES
  ('00000000-0000-4000-8000-0000000a0001', 'admin@tanmax.test'),
  ('00000000-0000-4000-8000-0000000a0002', 'exec@tanmax.test'),
  ('00000000-0000-4000-8000-0000000a0003', 'ro@tanmax.test'),
  ('00000000-0000-4000-8000-0000000a0004', 'tec@tanmax.test'),
  ('00000000-0000-4000-8000-0000000a0005', 'cliente@cliente.test');

SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public."user" WHERE id = '00000000-0000-4000-8000-0000000a0005'),
  'a signup creates no Carbon user (Carbon''s auth.users trigger is gone)');

INSERT INTO public.backoffice_users (auth_user_id, email, name, role, empresa_id) VALUES
  ('00000000-0000-4000-8000-0000000a0001', 'admin@tanmax.test', 'Ana Admin', 'admin', '3c71baa5-0000-4000-8000-00000000a716'),
  ('00000000-0000-4000-8000-0000000a0002', 'exec@tanmax.test', 'Ernesto Ejecutivo', 'executive', '3c71baa5-0000-4000-8000-00000000a716'),
  ('00000000-0000-4000-8000-0000000a0003', 'ro@tanmax.test', 'Rosa Lectura', 'readonly', '3c71baa5-0000-4000-8000-00000000a716'),
  ('00000000-0000-4000-8000-0000000a0004', 'tec@tanmax.test', 'Tomás Técnico', 'tecnico', '3c71baa5-0000-4000-8000-00000000a716'),
  (NULL, 'bot@tanmax.test', 'Alma', 'agente', '3c71baa5-0000-4000-8000-00000000a716');

SELECT pg_temp.check(
  (SELECT count(*) FROM public."user" WHERE email LIKE '%@tanmax.test') = 4,
  'staff with a login get a Carbon user before the company exists; the agente does not');

-- Cutover: seed the company and give every staff member access.
SELECT public.tanmax_carbon_cutover('3c71baa5-0000-4000-8000-00000000a716');
SELECT public.tanmax_carbon_cutover('3c71baa5-0000-4000-8000-00000000a716'); -- idempotent

SELECT pg_temp.check(
  (SELECT count(*) FROM public.company WHERE id = public.tanmax_company_id()
     AND name = 'TANMAX, S.A. DE C.V.' AND "taxId" = 'TAN010101AB1' AND "baseCurrencyCode" = 'MXN'
     AND timezone = 'America/Mexico_City' AND "countryCode" = 'MX' AND "auditLogEnabled") = 1,
  'company: Tanmax México, MXN, Mexico City, audit log on');
SELECT pg_temp.check(
  (SELECT "serviceLaborCostRate" IS NULL FROM public."companySettings" WHERE id = public.tanmax_company_id()),
  'labor cost rate left empty until Javier loads it');
SELECT pg_temp.check(
  (SELECT count(*) FROM public.location WHERE "companyId" = public.tanmax_company_id()
     AND "postalCode" = '06000' AND city = 'CDMX') = 1,
  'one headquarters location from the empresa address');
SELECT pg_temp.check(
  (SELECT count(*) FROM public."group" WHERE id IN (
     '00000000-0000-tnmx-mexi-co0000000001', '11111111-1111-tnmx-mexi-co0000000001',
     '22222222-2222-tnmx-mexi-co0000000001') AND "companyId" = public.tanmax_company_id()) = 3,
  'the three high-order groups, with the ids Carbon''s getGroupId gives');

-- Roles -> employee types.
SELECT pg_temp.check(
  (SELECT count(*) FROM public.employee e JOIN public."employeeType" t ON t.id = e."employeeTypeId"
    WHERE e."companyId" = public.tanmax_company_id() AND e.active AND t."systemType" = 'Admin'
      AND e.id IN ('00000000-0000-4000-8000-0000000a0001', '00000000-0000-4000-8000-0000000a0002')) = 2,
  'admin and executive are Admin');
SELECT pg_temp.check(
  (SELECT t.id FROM public.employee e JOIN public."employeeType" t ON t.id = e."employeeTypeId"
    WHERE e.id = '00000000-0000-4000-8000-0000000a0003' AND e."companyId" = public.tanmax_company_id())
    = public.tanmax_employee_type_id('readonly'),
  'readonly gets the read-only type');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.permission WHERE "employeeTypeId" = public.tanmax_employee_type_id('readonly') AND level <> 'View')
  AND (SELECT count(DISTINCT module) FROM public.permission WHERE "employeeTypeId" = public.tanmax_employee_type_id('readonly'))
    = (SELECT count(*) FROM unnest(enum_range(NULL::public."module"))),
  'the read-only type views every module and writes none');
SELECT pg_temp.check(
  (SELECT t.id FROM public.employee e JOIN public."employeeType" t ON t.id = e."employeeTypeId"
    WHERE e.id = '00000000-0000-4000-8000-0000000a0004' AND e."companyId" = public.tanmax_company_id())
    = public.tanmax_employee_type_id('tecnico'),
  'tecnico gets the técnico type');
SELECT pg_temp.check(
  (SELECT array_agg(module::text || ':' || coalesce(page, '*') || ':' || level::text ORDER BY module::text)
     FROM public.permission WHERE "employeeTypeId" = public.tanmax_employee_type_id('tecnico'))
    = ARRAY['People:people.timecards:Edit', 'Service:*:Edit'],
  'the técnico type edits service and timecards only');
SELECT pg_temp.check(
  (SELECT count(*) FROM public."userToCompany" WHERE "companyId" = public.tanmax_company_id()) = 4
  AND (SELECT count(*) FROM public."employeeJob" WHERE "companyId" = public.tanmax_company_id()) = 4,
  'four memberships and four job placements');

-- Changes in backoffice_users flow to Carbon.
UPDATE public.backoffice_users SET role = 'readonly' WHERE email = 'tec@tanmax.test';
SELECT pg_temp.check(
  (SELECT "employeeTypeId" FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a0004'
     AND "companyId" = public.tanmax_company_id()) = public.tanmax_employee_type_id('readonly'),
  'a role change moves the person to the new type');
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM public.membership WHERE "memberUserId" = '00000000-0000-4000-8000-0000000a0004'
            AND "groupId" = public.tanmax_employee_type_id('readonly'))
  AND NOT EXISTS (SELECT 1 FROM public.membership WHERE "memberUserId" = '00000000-0000-4000-8000-0000000a0004'
            AND "groupId" = public.tanmax_employee_type_id('tecnico')),
  'a role change moves the person to the new type''s group');

UPDATE public.backoffice_users SET active = false WHERE email = 'ro@tanmax.test';
SELECT pg_temp.check(
  NOT (SELECT active FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a0003' AND "companyId" = public.tanmax_company_id())
  AND NOT EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a0003'
                    AND "companyId" = public.tanmax_company_id()),
  'deactivating a staff member deactivates the employee and removes the membership');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public.membership m JOIN public."group" g ON g.id = m."groupId"
               WHERE m."memberUserId" = '00000000-0000-4000-8000-0000000a0003' AND g."companyId" = public.tanmax_company_id()),
  'deactivating removes the person from the company''s groups');

UPDATE public.backoffice_users SET active = true WHERE email = 'ro@tanmax.test';
SELECT pg_temp.check(
  (SELECT active FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a0003' AND "companyId" = public.tanmax_company_id())
  AND EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a0003'
                AND "companyId" = public.tanmax_company_id()),
  'reactivating restores the employee and the membership');
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM public.membership WHERE "memberUserId" = '00000000-0000-4000-8000-0000000a0003'
            AND "groupId" = public.tanmax_employee_type_id('readonly')),
  'reactivating restores the type group membership');

UPDATE public.backoffice_users SET auth_user_id = NULL, role = 'agente' WHERE email = 'exec@tanmax.test';
SELECT pg_temp.check(
  NOT (SELECT active FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a0002' AND "companyId" = public.tanmax_company_id())
  AND NOT EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a0002'),
  'unlinking the login revokes the old login''s access');

DELETE FROM public.backoffice_users WHERE email = 'admin@tanmax.test';
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a0001'),
  'deleting the backoffice row revokes access');

DO $$ BEGIN
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.tanmax_carbon_cutover('3c71baa5-0000-4000-8000-00000000a716');
    RAISE EXCEPTION 'FAIL: an API caller ran the cutover';
  EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'ok: an API caller cannot run the cutover';
  END;
  RESET ROLE;
END $$;

INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000a0006', 'nuevo@tanmax.test');
INSERT INTO public.backoffice_users (auth_user_id, email, name, role, empresa_id)
  VALUES ('00000000-0000-4000-8000-0000000a0006', 'nuevo@tanmax.test', 'Nora Nueva', 'tecnico', '3c71baa5-0000-4000-8000-00000000a716');
SELECT pg_temp.check(
  (SELECT active FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a0006' AND "companyId" = public.tanmax_company_id()),
  'a staff member added after the cutover becomes an employee at once');

-- The app caches claims in Redis, which SQL cannot reach: every access change
-- queues an Inngest event after commit, and a job clears those users' claims.
SELECT public.set_inngest_event_url('http://inngest.test/e/key');
UPDATE public.backoffice_users SET active = false WHERE email = 'nuevo@tanmax.test';
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM net.http_request_queue q
           WHERE convert_from(q.body, 'UTF8')::jsonb @> jsonb_build_object(
             'name', 'carbon/tanmax-staff.claims-changed',
             'data', jsonb_build_object('userIds', jsonb_build_array('00000000-0000-4000-8000-0000000a0006')))),
  'a revoke queues the claims-changed event for that user');
UPDATE public.backoffice_users SET last_login = now() WHERE email = 'ro@tanmax.test';
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM net.http_request_queue q
               WHERE convert_from(q.body, 'UTF8')::jsonb @> jsonb_build_object(
                 'data', jsonb_build_object('userIds', jsonb_build_array('00000000-0000-4000-8000-0000000a0003')))),
  'a last_login write queues nothing');

-- Carbon's user screens keep working, but write backoffice_users, which still
-- decides (Javier 2026-11-28): an invite is a pending staff row, accepting it
-- activates the row, a deactivation or a type change goes through it too.
CREATE FUNCTION pg_temp.raises(stmt text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RETURN false;
EXCEPTION WHEN OTHERS THEN
  RETURN true;
END $$;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000a000b', 'invitado@tanmax.test');
SELECT public.tanmax_record_staff_invite('00000000-0000-4000-8000-0000000a000b', 'Invitado@Tanmax.test', 'Iván Invitado', 'tnmx-type-tecnico');
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM public.backoffice_users WHERE email = 'invitado@tanmax.test'
           AND auth_user_id = '00000000-0000-4000-8000-0000000a000b' AND role = 'tecnico' AND NOT active),
  'a Carbon invite records a pending staff row with the role of the type');
SELECT pg_temp.check(
  NOT EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a000b'),
  'an invited person is not in the company until they accept');
SELECT pg_temp.check(
  pg_temp.raises($q$SELECT public.tanmax_record_staff_invite('00000000-0000-4000-8000-0000000a000b', 'invitado@tanmax.test', 'Iván', 'otro-tipo')$q$),
  'an invite on a type that is no Tanmax role is refused');
SELECT pg_temp.check(public.tanmax_set_staff_active('00000000-0000-4000-8000-0000000a000b', true),
  'accepting the invite activates the staff row');
SELECT pg_temp.check(
  EXISTS (SELECT 1 FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a000b'
           AND "companyId" = public.tanmax_company_id() AND active AND "employeeTypeId" = 'tnmx-type-tecnico')
  AND EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a000b' AND role = 'employee'),
  'an accepted invite is an active employee on the type of its role');
SELECT pg_temp.check(public.tanmax_set_staff_type('00000000-0000-4000-8000-0000000a000b', 'tnmx-type-readonly'),
  'a type change on a person is accepted');
SELECT pg_temp.check(
  (SELECT role FROM public.backoffice_users WHERE email = 'invitado@tanmax.test') = 'readonly'
  AND (SELECT "employeeTypeId" FROM public.employee WHERE id = '00000000-0000-4000-8000-0000000a000b'
        AND "companyId" = public.tanmax_company_id()) = 'tnmx-type-readonly',
  'a type change on a person becomes their role, and the role moves the type');
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000a0009', 'exec2@tanmax.test');
INSERT INTO public.backoffice_users (auth_user_id, email, name, role, empresa_id)
  VALUES ('00000000-0000-4000-8000-0000000a0009', 'exec2@tanmax.test', 'Elsa Ejecutiva', 'executive', '3c71baa5-0000-4000-8000-00000000a716');
SELECT public.tanmax_set_staff_type('00000000-0000-4000-8000-0000000a0009', 'tnmx-type-admin');
SELECT pg_temp.check(
  (SELECT role FROM public.backoffice_users WHERE email = 'exec2@tanmax.test') = 'executive',
  'the Admin type keeps an executive an executive');
SELECT pg_temp.check(
  pg_temp.raises($q$SELECT public.tanmax_set_staff_type('00000000-0000-4000-8000-0000000a000b', 'otro-tipo')$q$),
  'a type that is no Tanmax role is refused for a person');
SELECT pg_temp.check(public.tanmax_set_staff_active('00000000-0000-4000-8000-0000000a000b', false),
  'a Carbon deactivation is accepted');
SELECT pg_temp.check(
  NOT (SELECT active FROM public.backoffice_users WHERE email = 'invitado@tanmax.test')
  AND NOT EXISTS (SELECT 1 FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a000b'),
  'a Carbon deactivation deactivates the staff row, which revokes access');
SELECT pg_temp.check(NOT public.tanmax_set_staff_active('00000000-0000-4000-8000-0000000a0005', true),
  'a person with no staff row cannot be activated from Carbon');
SET LOCAL ROLE authenticated;
SELECT pg_temp.check(
  pg_temp.raises($q$SELECT public.tanmax_set_staff_active('00000000-0000-4000-8000-0000000a0003', false)$q$),
  'an API caller cannot change staff access');
RESET ROLE;

-- backoffice_users decides: a portal account that becomes staff is an employee.
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-4000-8000-0000000a0007', 'portal@tanmax.test');
INSERT INTO public."user" (id, email) VALUES ('00000000-0000-4000-8000-0000000a0007', 'portal@tanmax.test');
INSERT INTO public."userToCompany" ("userId", "companyId", role)
  VALUES ('00000000-0000-4000-8000-0000000a0007', public.tanmax_company_id(), 'customer');
INSERT INTO public.backoffice_users (auth_user_id, email, name, role, empresa_id)
  VALUES ('00000000-0000-4000-8000-0000000a0007', 'portal@tanmax.test', 'Paula Portal', 'readonly', '3c71baa5-0000-4000-8000-00000000a716');
SELECT pg_temp.check(
  (SELECT role::text FROM public."userToCompany" WHERE "userId" = '00000000-0000-4000-8000-0000000a0007'
     AND "companyId" = public.tanmax_company_id()) = 'employee',
  'a customer or supplier account that becomes staff becomes an employee');

ROLLBACK;
