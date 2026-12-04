\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

DO $proof$
DECLARE
  grp text; company_a text; company_b text; customer_a text; customer_b text;
  subject text := gen_random_uuid()::text;
  source_company_a uuid := gen_random_uuid(); source_company_b uuid := gen_random_uuid();
  source_user uuid := gen_random_uuid(); client_a uuid := gen_random_uuid(); client_b uuid := gen_random_uuid();
  visit_type text; request_id text; command_id text; event_id text; n integer;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('Identity deactivation ' || id(), 'system') RETURNING id INTO grp;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Identity deactivation A', grp, 'USD', 'America/Mexico_City') RETURNING id INTO company_a;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Identity deactivation B', grp, 'USD', 'America/Mexico_City') RETURNING id INTO company_b;
  INSERT INTO "user" (id, email) VALUES (subject, subject || '@identity.invalid');
  INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES
    (subject, company_a, 'customer'), (subject, company_b, 'customer');
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('IDENT-' || id(), 'Customer A', company_a, 'system') RETURNING id INTO customer_a;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('IDENT-' || id(), 'Customer B', company_b, 'system') RETURNING id INTO customer_b;
  INSERT INTO "customerAccount" (id, "companyId", "customerId") VALUES
    (subject, company_a, customer_a), (subject, company_b, customer_b);
  INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES
    (company_a, customer_a, source_company_a, 'system'), (company_b, customer_b, source_company_b, 'system');
  INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy") VALUES
    (company_a, customer_a, subject, source_company_a, source_user, client_a, 'system'),
    (company_b, customer_b, subject, source_company_b, source_user, client_b, 'system');
  INSERT INTO "serviceVisitType" ("companyId", name, kind, "createdBy")
    VALUES (company_a, 'Service', 'Service', 'system') RETURNING id INTO visit_type;
  INSERT INTO "serviceVisitRequest" ("companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description, "idempotencyKey", "requestPayload", "createdBy")
    VALUES (company_a, customer_a, visit_type, 'customer', 'customer', client_a::text, 'Historical request', 'identity-deactivation', '{}'::jsonb, subject)
    RETURNING id INTO request_id;
  INSERT INTO "serviceVisitRequestCommand" ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
    VALUES (company_a, request_id, 'customer', client_a::text, 'submit', 'identity-deactivation', '{}'::jsonb, '{}'::jsonb, subject)
    RETURNING id INTO command_id;
  INSERT INTO "serviceVisitRequestEvent" ("companyId", "requestId", "commandId", "eventType", "toStatus", version, "createdBy")
    VALUES (company_a, request_id, command_id, 'submitted', 'submitted', 0, subject) RETURNING id INTO event_id;

  -- The normal customer deactivation removes membership and then the account.
  DELETE FROM "userToCompany" WHERE "userId" = subject AND "companyId" = company_a;
  DELETE FROM "customerAccount" WHERE id = subject AND "companyId" = company_a;
  IF EXISTS (SELECT 1 FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = client_a) THEN
    RAISE EXCEPTION 'deactivated identity remains';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = client_b AND "companyId" = company_b) THEN
    RAISE EXCEPTION 'another company identity was removed';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "serviceVisitRequest" WHERE id = request_id AND "companyId" = company_a AND "requesterId" = client_a::text)
     OR NOT EXISTS (SELECT 1 FROM "serviceVisitRequestCommand" WHERE id = command_id AND "companyId" = company_a)
     OR NOT EXISTS (SELECT 1 FROM "serviceVisitRequestEvent" WHERE id = event_id AND "companyId" = company_a) THEN
    RAISE EXCEPTION 'request history was removed';
  END IF;

  -- Re-adding an account alone must not recreate a verified legacy identity.
  INSERT INTO "customerAccount" (id, "companyId", "customerId") VALUES (subject, company_a, customer_a);
  SELECT count(*) INTO n FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = client_a;
  IF n <> 0 THEN RAISE EXCEPTION 'reactivation recreated legacy identity'; END IF;
  INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
    VALUES (company_a, customer_a, subject, source_company_a, source_user, client_a, 'system');
  IF NOT EXISTS (SELECT 1 FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = client_a AND "companyId" = company_a) THEN
    RAISE EXCEPTION 'explicit reconciliation failed';
  END IF;
END
$proof$;
ROLLBACK;
