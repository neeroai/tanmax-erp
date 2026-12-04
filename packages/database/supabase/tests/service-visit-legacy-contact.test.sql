\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

DO $proof$
DECLARE
  grp text; company_a text; company_b text; customer_a text; customer_other text; customer_b text;
  contact_a text; contact_other text; contact_b text; target_a text; target_other text; target_b text;
  external_a uuid := gen_random_uuid(); n integer;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('Legacy contact ' || id(), 'system') RETURNING id INTO grp;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Contact A', grp, 'USD', 'America/Mexico_City') RETURNING id INTO company_a;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Contact B', grp, 'USD', 'America/Mexico_City') RETURNING id INTO company_b;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CONTACT-' || id(), 'Customer A', company_a, 'system') RETURNING id INTO customer_a;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CONTACT-' || id(), 'Other customer A', company_a, 'system') RETURNING id INTO customer_other;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CONTACT-' || id(), 'Customer B', company_b, 'system') RETURNING id INTO customer_b;
  INSERT INTO contact ("companyId", "firstName", "lastName") VALUES (company_a, 'Synthetic', 'A') RETURNING id INTO contact_a;
  INSERT INTO contact ("companyId", "firstName", "lastName") VALUES (company_a, 'Synthetic', 'Other') RETURNING id INTO contact_other;
  INSERT INTO contact ("companyId", "firstName", "lastName") VALUES (company_b, 'Synthetic', 'B') RETURNING id INTO contact_b;
  INSERT INTO "customerContact" ("companyId", "customerId", "contactId") VALUES (company_a, customer_a, contact_a) RETURNING id INTO target_a;
  INSERT INTO "customerContact" ("companyId", "customerId", "contactId") VALUES (company_a, customer_other, contact_other) RETURNING id INTO target_other;
  INSERT INTO "customerContact" ("companyId", "customerId", "contactId") VALUES (company_b, customer_b, contact_b) RETURNING id INTO target_b;

  INSERT INTO "serviceVisitLegacyContact" ("companyId", "customerId", "customerContactId", "externalId", "createdBy")
    VALUES (company_a, customer_a, target_a, external_a, 'system');
  BEGIN
    INSERT INTO "serviceVisitLegacyContact" ("companyId", "customerId", "customerContactId", "externalId", "createdBy")
      VALUES (company_a, customer_a, target_other, gen_random_uuid(), 'system');
    RAISE EXCEPTION 'other customer accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyContact" ("companyId", "customerId", "customerContactId", "externalId", "createdBy")
      VALUES (company_a, customer_a, target_b, gen_random_uuid(), 'system');
    RAISE EXCEPTION 'other company accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyContact" ("companyId", "customerId", "customerContactId", "externalId", "createdBy")
      VALUES (company_a, customer_other, target_other, external_a, 'system');
    RAISE EXCEPTION 'duplicate legacy contact accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyContact" ("companyId", "customerId", "customerContactId", "externalId", "createdBy")
      VALUES (company_a, customer_a, target_a, gen_random_uuid(), 'system');
    RAISE EXCEPTION 'duplicate target accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;

  DELETE FROM "customerContact" WHERE id = target_a AND "companyId" = company_a;
  SELECT count(*) INTO n FROM "serviceVisitLegacyContact" WHERE "companyId" = company_a AND "externalId" = external_a;
  IF n <> 0 THEN RAISE EXCEPTION 'contact deletion did not revoke mapping'; END IF;
END
$proof$;
ROLLBACK;
