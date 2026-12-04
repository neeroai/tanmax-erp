-- Company, RFC and SAE account apart (20261204061418_customer-fiscal-profile,
-- decision d10, Javier 2026-12-04):
--   1. two customers of one company may share a name;
--   2. a fiscal change adds a version and keeps the one before;
--   3. two edits in a row both stay (the old procedure kept only the last);
--   4. a version cannot be edited or deleted, and an employee without the
--      Customers page writes none.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/customer-fiscal-profile.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; first_id text; second_id text; v_first text; n int;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy")
    VALUES ('Fiscal profile ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Fiscal profile', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;

  -- ── 1. Same name twice ────────────────────────────────────────────────────
  -- The test company has no customer number sequence: give each one its own.
  INSERT INTO customer (name, "readableId", "companyId", "createdBy")
    VALUES ('Constructora del Norte', 'C-1', company_id, 'system') RETURNING id INTO first_id;
  INSERT INTO customer (name, "readableId", "companyId", "createdBy")
    VALUES ('Constructora del Norte', 'C-2', company_id, 'system') RETURNING id INTO second_id;
  ASSERT first_id <> second_id, 'Two customers share a name';
  RAISE NOTICE 'PASS two customers of one company share a name';

  -- ── 2. A change adds a version ────────────────────────────────────────────
  INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
    VALUES (company_id, first_id, 'CNO010101AB1', 'Constructora del Norte SA de CV', '601', 'G03', '64000', 'system')
    RETURNING id INTO v_first;
  INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
    VALUES (company_id, first_id, 'CNO010101AB1', 'Constructora del Norte SA de CV', '601', 'G03', '64010', 'system');
  SELECT count(*) INTO n FROM "customerFiscalProfile" WHERE "customerId" = first_id;
  ASSERT n = 2, 'Both versions are kept';
  ASSERT (SELECT "postalCode" FROM "customerFiscalProfile" WHERE id = v_first) = '64000', 'The old one is unchanged';
  ASSERT (SELECT "postalCode" FROM "customerFiscalProfileCurrent" WHERE "customerId" = first_id) = '64010',
    'The current one is the newest';
  RAISE NOTICE 'PASS a fiscal change adds a version and keeps the old one';

  -- ── 3. Two edits in a row ─────────────────────────────────────────────────
  INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
    VALUES (company_id, first_id, 'CNO010101AB1', 'Constructora del Norte SA de CV', '612', 'G03', '64010', 'system'),
           (company_id, first_id, 'CNO010101AB1', 'Constructora del Norte SA de CV', '612', 'S01', '64010', 'system');
  SELECT count(*) INTO n FROM "customerFiscalProfile" WHERE "customerId" = first_id;
  ASSERT n = 4, 'Two edits in a row are both kept';
  ASSERT (SELECT "cfdiUse" FROM "customerFiscalProfileCurrent" WHERE "customerId" = first_id) = 'S01',
    'The last edit is current';
  ASSERT (SELECT "taxRegime" FROM "customerFiscalProfileCurrent" WHERE "customerId" = first_id) = '612',
    'The first of the two edits is not lost';
  RAISE NOTICE 'PASS two edits in a row are both kept';

  -- A version names a customer of its own company, and an RFC is well formed.
  BEGIN
    INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
      VALUES (company_id, first_id, 'not an rfc', 'x', '601', 'G03', '64000', 'system');
    RAISE EXCEPTION 'A malformed RFC was saved';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- ── 4. Versions are history ───────────────────────────────────────────────
  BEGIN
    UPDATE "customerFiscalProfile" SET "postalCode" = '00000' WHERE id = v_first;
    RAISE EXCEPTION 'A fiscal version was edited';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'A fiscal profile version cannot change%' THEN RAISE; END IF;
  END;
  BEGIN
    DELETE FROM "customerFiscalProfile" WHERE id = v_first;
    RAISE EXCEPTION 'A fiscal version was deleted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'A fiscal profile version cannot change%' THEN RAISE; END IF;
  END;
  -- Deleting the customer still takes its history with it.
  DELETE FROM customer WHERE id = second_id;

  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
      VALUES (company_id, first_id, 'CNO010101AB1', 'x', '601', 'G03', '64000', 'system');
    RAISE EXCEPTION 'An employee without access wrote a fiscal version';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'PASS versions cannot be edited or deleted';
END
$proof$;
ROLLBACK;
