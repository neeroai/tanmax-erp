-- What goes to SAE (20261204100000_sae-release, decisions d03, d05, d06 and
-- d14, Javier 2026-12-04): a person registers each approved document in SAE
-- by hand, from a work list, and captures its key; it is confirmed only when
-- the document read back matches.
--   1. an approved quote is on the list, an unapproved one is not, and so is a
--      customer that SAE does not have yet;
--   2. a pedido goes to SAE only when it is approved, worth more than zero, its customer is in SAE
--      and, when the company asks for it, its release was approved; released
--      twice it is one request;
--   3. a captured key with a different document is a Mismatch and stays on
--      the list; the right one confirms it and takes it off;
--   4. employees cannot release.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-release.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; source_id text; customer_id text;
  draft_quote text; approved_quote text; order_id text; cmd text; again text; item_id text; zero_id text;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('SAE release ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE release', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-rel-' || id(), 'Sae7') RETURNING id INTO source_id;
  INSERT INTO customer (name, "readableId", "companyId", "createdBy")
    VALUES ('Cliente nuevo', 'C-9', company_id, 'system') RETURNING id INTO customer_id;
  INSERT INTO quote ("quoteId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('Q-D-' || id(), company_id, customer_id, 'MXN', 'Draft', 'system') RETURNING id INTO draft_quote;
  INSERT INTO quote ("quoteId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('Q-A-' || id(), company_id, customer_id, 'MXN', 'Approved', 'system') RETURNING id INTO approved_quote;

  -- ── 1. The work list ──────────────────────────────────────────────────────
  ASSERT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordType" = 'quote' AND "recordId" = approved_quote),
    'an approved quote is on the list';
  ASSERT NOT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordId" = draft_quote),
    'an unapproved quote is not';
  ASSERT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordType" = 'customer' AND "recordId" = customer_id),
    'a customer SAE does not have yet is on the list';
  RAISE NOTICE 'PASS approved quotes and new customers are on the list, unapproved quotes are not';

  -- ── 2. Releasing a pedido ─────────────────────────────────────────────────
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", "exchangeRate", status, "createdBy")
    VALUES ('SO-R-' || id(), company_id, customer_id, 'MXN', 1, 'Draft', 'system') RETURNING id INTO order_id;
  INSERT INTO item ("readableId", name, type, "replenishmentSystem", "itemTrackingType", "companyId", "createdBy")
    VALUES ('T-BLIND', 'Persiana', 'Part', 'Buy', 'Inventory', company_id, 'system') RETURNING id INTO item_id;
  INSERT INTO "salesOrderLine" ("salesOrderId", "salesOrderLineType", "itemId", "description", "companyId", "saleQuantity", "unitPrice", "taxPercent", "createdBy")
    VALUES (order_id, 'Part', item_id, NULL, company_id, 2, 500, 0.16, 'system'),
           (order_id, 'Comment', NULL, 'Instalar el lunes', company_id, 0, 0, 0, 'system');
  BEGIN
    PERFORM sae_release_order(company_id, order_id, source_id);
    RAISE EXCEPTION 'a draft pedido was released';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'ORDER_SAE_NOT_APPROVED%' THEN RAISE; END IF;
  END;
  UPDATE "salesOrder" SET status = 'Confirmed' WHERE id = order_id;
  BEGIN
    PERFORM sae_release_order(company_id, order_id, source_id);
    RAISE EXCEPTION 'a pedido whose customer SAE does not have was released';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'ORDER_CUSTOMER_NOT_IN_SAE%' THEN RAISE; END IF;
  END;
  INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
    VALUES (company_id, source_id, 'customer', customer_id, '      C9');
  ASSERT NOT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordType" = 'customer'),
    'a customer with its SAE key leaves the list';
  INSERT INTO "approvalRule" ("companyId", "documentType", "enabled", "createdBy")
    VALUES (company_id, 'salesOrderSaeRelease', true, 'system');
  BEGIN
    PERFORM sae_release_order(company_id, order_id, source_id);
    RAISE EXCEPTION 'a pedido was released without its approval';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'ORDER_SAE_RELEASE_NOT_APPROVED%' THEN RAISE; END IF;
  END;
  INSERT INTO "approvalRequest" ("companyId", "documentType", "documentId", status, "requestedBy", "createdBy")
    VALUES (company_id, 'salesOrderSaeRelease', order_id, 'Approved', 'system', 'system');
  -- A pedido worth nothing has nothing for SAE to bill (Javier 2026-12-04).
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", "exchangeRate", status, "createdBy")
    VALUES ('SO-Z-' || id(), company_id, customer_id, 'MXN', 1, 'Confirmed', 'system') RETURNING id INTO zero_id;
  INSERT INTO "approvalRequest" ("companyId", "documentType", "documentId", status, "requestedBy", "createdBy")
    VALUES (company_id, 'salesOrderSaeRelease', zero_id, 'Approved', 'system', 'system');
  BEGIN
    PERFORM sae_release_order(company_id, zero_id, source_id);
    RAISE EXCEPTION 'a pedido of zero went to SAE';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'ORDER_SAE_ZERO_AMOUNT%' THEN RAISE; END IF;
  END;
  cmd := sae_release_order(company_id, order_id, source_id);
  again := sae_release_order(company_id, order_id, source_id);
  ASSERT cmd = again, 'released twice is one request';
  ASSERT (SELECT expected FROM "saeCommand" WHERE id = cmd) = '{"amount": 1160.00, "currency": "MXN", "lineCount": 1}'::jsonb,
    format('expected 1,160 MXN in one line, got %s', (SELECT expected FROM "saeCommand" WHERE id = cmd));
  ASSERT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordType" = 'salesOrder' AND "recordId" = order_id),
    'a released pedido is on the list';
  RAISE NOTICE 'PASS a pedido goes to SAE only approved, worth something, with its customer in SAE and its release approved';

  -- ── 3. Capturing the key ──────────────────────────────────────────────────
  ASSERT sae_command_confirm(company_id, cmd, ' P0000777',
    sae_read_back('{"IMPORTE": "1000", "TIPCAMB": "1", "NUM_MONED": "1"}', 1)) = 'Mismatch', 'another document is a Mismatch';
  ASSERT (SELECT state FROM "saeWorkList" WHERE "recordId" = order_id) = 'Mismatch', 'a mismatch stays on the list';
  ASSERT sae_command_confirm(company_id, cmd, ' P0000777',
    sae_read_back('{"IMPORTE": "1160", "TIPCAMB": "1", "NUM_MONED": "1"}', 1)) = 'Confirmed', 'the right one confirms';
  ASSERT NOT EXISTS (SELECT 1 FROM "saeWorkList" WHERE "companyId" = company_id AND "recordId" = order_id),
    'a confirmed pedido leaves the list';
  RAISE NOTICE 'PASS a key is confirmed only when the document read back matches';

  -- ── 4. Employees ──────────────────────────────────────────────────────────
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    PERFORM sae_release_order(company_id, order_id, source_id);
    RAISE EXCEPTION 'an employee released a pedido';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'PASS employees cannot release';
END
$proof$;
ROLLBACK;
