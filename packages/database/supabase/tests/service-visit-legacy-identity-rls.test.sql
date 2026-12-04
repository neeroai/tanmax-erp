\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

CREATE FUNCTION pg_temp.act_as(user_id text) RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', user_id, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.path', '/test', true);
END;
$fn$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pg_temp TO authenticated;

DO $proof$
DECLARE
  grp text; a text; b text; customer_a text;
  employee_a text := gen_random_uuid()::text; employee_b text := gen_random_uuid()::text;
  source_company uuid := gen_random_uuid(); source_user uuid := gen_random_uuid(); source_client uuid := gen_random_uuid();
  n integer;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('Visit identity ' || id(), 'system') RETURNING id INTO grp;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Visit identity A', grp, 'USD', 'America/Mexico_City') RETURNING id INTO a;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Visit identity B', grp, 'USD', 'America/Mexico_City') RETURNING id INTO b;
  INSERT INTO "user" (id, email) VALUES
    (employee_a, employee_a || '@identity.invalid'), (employee_b, employee_b || '@identity.invalid');
  INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES
    (employee_a, a, 'employee'), (employee_b, b, 'employee');
  INSERT INTO customer ("readableId", name, "companyId", "createdBy") VALUES ('ID-' || id(), 'Visit customer', a, 'system') RETURNING id INTO customer_a;
  INSERT INTO "customerAccount" (id, "customerId", "companyId") VALUES (employee_a, customer_a, a);
  INSERT INTO "serviceVisitLegacyCustomer" (id, "companyId", "customerId", "legacyCompanyId", "createdBy")
    VALUES ('identity-customer-test', a, customer_a, source_company, 'system');
  INSERT INTO "serviceVisitLegacyIdentity" (id, "companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
    VALUES ('identity-user-test', a, customer_a, employee_a, source_company, source_user, source_client, 'system');

  EXECUTE 'SET LOCAL ROLE authenticated';
  PERFORM pg_temp.act_as(employee_a);
  SELECT count(*) INTO n FROM "serviceVisitLegacyIdentity" WHERE id = 'identity-user-test';
  IF n <> 0 THEN RAISE EXCEPTION 'employee read identity'; END IF;
  BEGIN
    INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
      VALUES (a, customer_a, employee_a, source_company, gen_random_uuid(), gen_random_uuid(), 'system');
    RAISE EXCEPTION 'employee inserted identity';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE "serviceVisitLegacyIdentity" SET "legacyUserId" = gen_random_uuid() WHERE id = 'identity-user-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'employee updated identity'; END IF;
  DELETE FROM "serviceVisitLegacyIdentity" WHERE id = 'identity-user-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'employee deleted identity'; END IF;
  PERFORM pg_temp.act_as(employee_b);
  SELECT count(*) INTO n FROM "serviceVisitLegacyCustomer" WHERE id = 'identity-customer-test';
  IF n <> 0 THEN RAISE EXCEPTION 'other employee read customer mapping'; END IF;
  BEGIN
    INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
      VALUES (a, customer_a, gen_random_uuid(), 'system');
    RAISE EXCEPTION 'other employee inserted customer mapping';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE "serviceVisitLegacyCustomer" SET "legacyCompanyId" = gen_random_uuid() WHERE id = 'identity-customer-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'other employee updated customer mapping'; END IF;
  DELETE FROM "serviceVisitLegacyCustomer" WHERE id = 'identity-customer-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 0 THEN RAISE EXCEPTION 'other employee deleted customer mapping'; END IF;
  EXECUTE 'RESET ROLE';

  EXECUTE 'SET LOCAL ROLE service_role';
  SELECT count(*) INTO n FROM "serviceVisitLegacyIdentity" WHERE id = 'identity-user-test';
  IF n <> 1 THEN RAISE EXCEPTION 'service cannot read identity'; END IF;
  INSERT INTO "serviceVisitLegacyIdentity" (id, "companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
    VALUES ('identity-service-test', a, customer_a, employee_a, source_company, gen_random_uuid(), gen_random_uuid(), 'system');
  UPDATE "serviceVisitLegacyIdentity" SET "legacyUserId" = gen_random_uuid() WHERE id = 'identity-service-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'service cannot update identity'; END IF;
  DELETE FROM "serviceVisitLegacyIdentity" WHERE id = 'identity-service-test';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'service cannot delete identity'; END IF;
  EXECUTE 'RESET ROLE';
END
$proof$;
ROLLBACK;
