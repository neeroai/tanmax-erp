-- A pedido SAE cancels (20261204061902_sae-order-cancellation, decision d11,
-- Javier 2026-12-04): SAE wins, the order is recorded as cancelled and a case
-- opens for a person to review the work already done.
--   1. an order In Production is cancelled even though the cancellation needs
--      an approval in this company, and one case opens;
--   2. the same cancellation twice leaves one case;
--   3. an approved order too;
--   4. a key no order is linked to changes nothing and says so;
--   5. a person still needs the approval to cancel by hand.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-order-cancellation.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; source_id text; customer_id text;
  in_production text; approved text; manual text; result text; n int;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy")
    VALUES ('SAE cancel ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE cancel', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-cancel-' || id(), 'Sae7') RETURNING id INTO source_id;
  INSERT INTO customer (name, "companyId", "createdBy")
    VALUES ('Cliente', company_id, 'system') RETURNING id INTO customer_id;

  -- The company asks for an approved request before an order is cancelled.
  INSERT INTO "approvalRule" ("companyId", "documentType", "enabled", "createdBy")
    VALUES (company_id, 'salesOrderCancellation', true, 'system');
  ASSERT sales_order_requires(company_id, 'salesOrderCancellation'), 'The company requires approval to cancel';

  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('SO-P-' || id(), company_id, customer_id, 'MXN', 'In Production', 'system') RETURNING id INTO in_production;
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('SO-A-' || id(), company_id, customer_id, 'MXN', 'Confirmed', 'system') RETURNING id INTO approved;
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('SO-M-' || id(), company_id, customer_id, 'MXN', 'Confirmed', 'system') RETURNING id INTO manual;
  INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
    VALUES (company_id, source_id, 'salesOrder', in_production, ' P0000101'),
           (company_id, source_id, 'salesOrder', approved, ' P0000102');

  -- ── 1. In Production ──────────────────────────────────────────────────────
  result := sae_order_cancelled(company_id, source_id, ' P0000101');
  ASSERT result = 'Cancelled', format('Cancelled, got %s', result);
  SET CONSTRAINTS ALL IMMEDIATE;  -- run the deferred cancellation guard now
  ASSERT (SELECT status FROM "salesOrder" WHERE id = in_production) = 'Cancelled', 'Recorded as cancelled';
  SELECT count(*) INTO n FROM "saeReconciliation"
    WHERE "recordType" = 'salesOrder' AND "recordId" = in_production AND status = 'Open';
  ASSERT n = 1, 'One case is open';
  ASSERT (SELECT differences->'cancelledInSae'->>'statusBefore' FROM "saeReconciliation"
          WHERE "recordId" = in_production) = 'In Production', 'The case says what the order was doing';
  RAISE NOTICE 'PASS an order in production is cancelled by SAE and opens a case';

  -- ── 2. Twice ──────────────────────────────────────────────────────────────
  ASSERT sae_order_cancelled(company_id, source_id, ' P0000101') = 'Cancelled', 'Idempotent';
  SELECT count(*) INTO n FROM "saeReconciliation" WHERE "recordId" = in_production;
  ASSERT n = 1, 'The same cancellation twice leaves one case';
  RAISE NOTICE 'PASS the same cancellation twice leaves one case';

  -- ── 3. Approved order ─────────────────────────────────────────────────────
  ASSERT sae_order_cancelled(company_id, source_id, ' P0000102') = 'Cancelled', 'Approved order';
  SET CONSTRAINTS ALL IMMEDIATE;
  ASSERT (SELECT status FROM "salesOrder" WHERE id = approved) = 'Cancelled', 'Approved order cancelled';
  RAISE NOTICE 'PASS an approved order is cancelled by SAE';

  -- ── 4. Unknown key ────────────────────────────────────────────────────────
  ASSERT sae_order_cancelled(company_id, source_id, 'P0000999') = 'Unlinked', 'An unlinked key says so';
  ASSERT (SELECT status FROM "salesOrder" WHERE id = manual) = 'Confirmed', 'Nothing else changed';
  RAISE NOTICE 'PASS an unlinked key changes nothing';

  -- ── 5. By hand the approval still applies ─────────────────────────────────
  BEGIN
    UPDATE "salesOrder" SET status = 'Cancelled' WHERE id = manual;
    SET CONSTRAINTS ALL IMMEDIATE;
    RAISE EXCEPTION 'A person cancelled without the approval';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'ORDER_CANCELLATION_NOT_APPROVED%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS a person still needs the approval to cancel';
END
$proof$;
ROLLBACK;
