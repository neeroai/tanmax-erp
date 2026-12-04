-- SAE identity (20261204052113_sae-identity): where each SAE database is, which
-- SAE key belongs to which of our records, and each request to register a
-- record in SAE, confirmed only when the document read back matches.
--   1. a company links three SAE accounts; one account never lands in two
--      companies, and keys keep their exact spaces and zeros;
--   2. a request made twice is one request;
--   3. a read-back with another amount, currency or line count is not
--      confirmed and opens a difference; a matching one confirms and links;
--   4. a changed server fingerprint stops new requests;
--   5. employees cannot write any of it.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-identity.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; a_id text; b_id text; a_source text; b_source text;
  customer_id text; other_customer text; order_id text;
  first_cmd text; again_cmd text; cmd text; result text; n int;
  expected jsonb := '{"amount": "1160.00", "currency": "MXN", "lineCount": 2}';
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy")
    VALUES ('SAE identity ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE A', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO a_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE B', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO b_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (a_id, 'Main', 'srv-a|guid-a', 'Sae7A') RETURNING id INTO a_source;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (b_id, 'Main', 'srv-b|guid-b', 'Sae7B') RETURNING id INTO b_source;
  customer_id := 'cust-' || id();
  other_customer := 'cust-' || id();
  order_id := 'so-' || id();

  -- ── 1. Three accounts, exact keys ─────────────────────────────────────────
  INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
    VALUES (a_id, a_source, 'customer', customer_id, '     12'),
           (a_id, a_source, 'customer', customer_id, '0012'),
           (a_id, a_source, 'customer', customer_id, '12');
  SELECT count(*) INTO n FROM "saeKey" WHERE "recordId" = customer_id;
  ASSERT n = 3, 'Three accounts are linked to one company';
  ASSERT EXISTS (SELECT 1 FROM "saeKey" WHERE "recordId" = customer_id AND "saeKey" = '     12'),
    'A key keeps its leading spaces';

  BEGIN
    INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
      VALUES (a_id, a_source, 'customer', other_customer, '0012');
    RAISE EXCEPTION 'One SAE account was linked to two records';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  BEGIN
    -- Another company cannot link through a source it does not own.
    INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
      VALUES (b_id, a_source, 'customer', other_customer, '77');
    RAISE EXCEPTION 'A company linked a key through another company''s source';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    -- The same SAE database cannot serve two companies.
    INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
      VALUES (b_id, 'Copy', 'srv-a|guid-a', 'Sae7A');
    RAISE EXCEPTION 'One SAE database became the source of two companies';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  RAISE NOTICE 'PASS three accounts per company, exact keys, never in two companies';

  -- ── 2. A request made twice is one request ────────────────────────────────
  first_cmd := sae_command_request(a_id, a_source, 'salesOrder', order_id, 'create', expected);
  again_cmd := sae_command_request(a_id, a_source, 'salesOrder', order_id, 'create', expected);
  ASSERT first_cmd = again_cmd, 'The second request returns the first';
  SELECT count(*) INTO n FROM "saeCommand" WHERE "recordId" = order_id;
  ASSERT n = 1, 'One request is stored';
  RAISE NOTICE 'PASS a request made twice is one request';

  -- ── 3. Confirmed only when the read-back matches ──────────────────────────
  result := sae_command_confirm(a_id, first_cmd, 'P0005160',
    '{"amount": "1160.00", "currency": "USD", "lineCount": 2}');
  ASSERT result = 'Mismatch', 'Another currency is not confirmed';
  ASSERT (SELECT status FROM "saeCommand" WHERE id = first_cmd) = 'Mismatch', 'Stored as mismatch';
  ASSERT NOT EXISTS (SELECT 1 FROM "saeKey" WHERE "recordId" = order_id), 'No key is linked';
  SELECT count(*) INTO n FROM "saeReconciliation" WHERE "commandId" = first_cmd AND status = 'Open';
  ASSERT n = 1, 'A difference is open';
  ASSERT (SELECT differences ? 'currency' FROM "saeReconciliation" WHERE "commandId" = first_cmd),
    'The difference names the currency';

  -- The same wrong read-back twice opens one difference, not two.
  PERFORM sae_command_confirm(a_id, first_cmd, 'P0005160',
    '{"amount": "1160.00", "currency": "USD", "lineCount": 2}');
  SELECT count(*) INTO n FROM "saeReconciliation" WHERE "commandId" = first_cmd;
  ASSERT n = 1, 'One difference per request';

  FOREACH result IN ARRAY ARRAY[
    '{"amount": "1160.01", "currency": "MXN", "lineCount": 2}',
    '{"amount": "1160.00", "currency": "MXN", "lineCount": 3}',
    '{"amount": "1160.00", "currency": "MXN"}'
  ] LOOP
    cmd := sae_command_request(a_id, a_source, 'quote', 'q-' || id(), 'create', expected);
    ASSERT sae_command_confirm(a_id, cmd, 'Q1', result::jsonb) = 'Mismatch',
      format('Not confirmed: %s', result);
  END LOOP;

  cmd := sae_command_request(a_id, a_source, 'salesOrder', 'so-' || id(), 'create', expected);
  ASSERT sae_command_confirm(a_id, cmd, ' P0005161', '{"amount": "1160", "currency": "MXN", "lineCount": 2}') = 'Confirmed',
    'A matching read-back confirms';
  ASSERT EXISTS (SELECT 1 FROM "saeKey" k JOIN "saeCommand" c ON c."recordId" = k."recordId"
                 WHERE c.id = cmd AND k."saeKey" = ' P0005161' AND k."recordType" = 'salesOrder'),
    'The confirmed key is linked, exactly as SAE wrote it';
  -- A confirmed request for the same record can be asked again later (an update).
  ASSERT sae_command_request(a_id, a_source, 'salesOrder',
    (SELECT "recordId" FROM "saeCommand" WHERE id = cmd), 'create', expected) <> cmd,
    'A closed request does not absorb a new one';
  RAISE NOTICE 'PASS confirmed only when amount, currency and lines match';

  -- ── 4. A changed server stops new requests ────────────────────────────────
  UPDATE "saeSource" SET "serverFingerprint" = 'srv-a-new|guid-a' WHERE id = a_source;
  ASSERT (SELECT "outboundPaused" FROM "saeSource" WHERE id = a_source), 'The source pauses';
  BEGIN
    PERFORM sae_command_request(a_id, a_source, 'customer', 'c-' || id(), 'create', expected);
    RAISE EXCEPTION 'A request went out after the server changed';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM NOT LIKE 'SAE source is paused%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS a changed server fingerprint stops new requests';

  -- ── 5. Employees write nothing ────────────────────────────────────────────
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
      VALUES (a_id, a_source, 'customer', other_customer, '99');
    RAISE EXCEPTION 'An employee linked an SAE key';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM sae_command_request(a_id, b_source, 'customer', 'c-' || id(), 'create', expected);
    RAISE EXCEPTION 'An employee requested an SAE registration';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'PASS employees cannot write SAE identity';
END
$proof$;
ROLLBACK;
