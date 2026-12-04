\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

DO $proof$
DECLARE
  company_id text; customer_id text; type_id text; group_a text; group_b text;
  crew_a text; crew_b text; staff text := gen_random_uuid()::text;
  key_id text; raw_key text := 'capacity-test-' || gen_random_uuid()::text;
BEGIN
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Capacity without group', NULL, 'USD', 'UTC') RETURNING id INTO company_id;
  INSERT INTO "user" (id, email) VALUES (staff, staff || '@capacity.invalid');
  INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (staff, company_id, 'employee');
  INSERT INTO permission ("companyId", "userId", module, page, level, "createdBy")
    VALUES (company_id, staff, 'Service', 'service.visits', 'Full', 'system');
  INSERT INTO "apiKey" (name, "keyHash", "companyId", "createdBy")
    VALUES ('Capacity test', encode(extensions.digest(raw_key::bytea, 'sha256'), 'hex'), company_id, 'system') RETURNING id INTO key_id;
  INSERT INTO permission ("companyId", "apiKeyId", module, page, level, "createdBy")
    VALUES (company_id, key_id, 'Service', 'service.visits', 'Full', 'system');
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CAP-' || id(), 'Customer', company_id, 'system') RETURNING id INTO customer_id;
  INSERT INTO "serviceVisitType" (name, kind, "companyId", "createdBy")
    VALUES ('Service', 'Service', company_id, 'system') RETURNING id INTO type_id;
  INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
    VALUES (company_id, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', 'system');
  INSERT INTO "group" (name, "companyId") VALUES ('A', company_id) RETURNING id INTO group_a;
  INSERT INTO "group" (name, "companyId") VALUES ('B', company_id) RETURNING id INTO group_b;
  INSERT INTO membership ("groupId", "memberUserId") VALUES (group_a, staff), (group_b, staff);
  INSERT INTO crew (name, "groupId", "companyId", "createdBy") VALUES ('A', group_a, company_id, 'system') RETURNING id INTO crew_a;
  INSERT INTO crew (name, "groupId", "companyId", "createdBy") VALUES ('B', group_b, company_id, 'system') RETURNING id INTO crew_b;
  INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
    VALUES (type_id, customer_id, '2027-01-04', 'Morning', crew_a, company_id, 'system');

  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', staff, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.headers', '{}', true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
      VALUES (type_id, customer_id, '2027-01-04', 'Morning', crew_b, company_id, staff);
    RAISE EXCEPTION 'authenticated employee bypassed person capacity';
  EXCEPTION WHEN exclusion_violation THEN NULL; END;
  EXECUTE 'RESET ROLE';

  PERFORM set_config('request.jwt.claims', jsonb_build_object('role', 'anon')::text, true);
  PERFORM set_config('request.headers', jsonb_build_object('carbon-key', raw_key)::text, true);
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
      VALUES (type_id, customer_id, '2027-01-04', 'Morning', crew_b, company_id, staff);
    RAISE EXCEPTION 'API key bypassed person capacity';
  EXCEPTION WHEN exclusion_violation THEN NULL; END;
  EXECUTE 'RESET ROLE';

  EXECUTE 'SET LOCAL ROLE service_role';
  BEGIN
    INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
      VALUES (type_id, customer_id, '2027-01-04', 'Morning', crew_b, company_id, staff);
    RAISE EXCEPTION 'service role bypassed person capacity';
  EXCEPTION WHEN exclusion_violation THEN NULL; END;
  EXECUTE 'RESET ROLE';
END
$proof$;
ROLLBACK;
