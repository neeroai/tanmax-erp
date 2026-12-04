-- Currency and exchange rate per document (20261204080000_document-currency,
-- decision d09, Javier 2026-12-04):
--   1. a 100 USD pedido that goes to SAE and comes back is still 100 USD, and
--      what the old procedure stored (100 as pesos) is a Mismatch;
--   2. a stale or factory rate cannot be approved (quote) or confirmed (pedido);
--      a fresh rate and the base currency can;
--   3. a down payment in pesos on a pedido in dollars keeps both currencies,
--      and one without a currency takes the pedido's.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/document-currency.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; customer_id text; source_id text; order_id text;
  quote_id text; base_order text; cmd text; back jsonb; result text; dp_id text;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('Currency ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Currency', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "companySettings" (id) VALUES (company_id) ON CONFLICT (id) DO NOTHING;
  INSERT INTO customer (name, "companyId", "createdBy") VALUES ('Cliente', company_id, 'system') RETURNING id INTO customer_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-cur-' || id(), 'Sae7') RETURNING id INTO source_id;

  -- ── 1. Round trip through SAE ─────────────────────────────────────────────
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", "exchangeRate", "createdBy")
    VALUES ('SO-USD-' || id(), company_id, customer_id, 'USD', 0.0540540541, 'system') RETURNING id INTO order_id;
  cmd := sae_command_request(company_id, source_id, 'salesOrder', order_id, 'create',
    '{"amount": "100", "currency": "USD", "lineCount": "1"}');
  -- SAE keeps a document's total in its own currency with the rate beside it:
  -- 100 USD is IMPORTE 100, NUM_MONED 2, TIPCAMB 18.5 (measured in the copy).
  back := sae_read_back('{"IMPORTE": "100.00", "TIPCAMB": "18.5", "NUM_MONED": "2"}', 1);
  ASSERT back->>'currency' = 'USD' AND (back->>'amount')::numeric = 100, format('100 USD back, got %s', back);
  result := sae_command_confirm(company_id, cmd, ' P0000900', back);
  ASSERT result = 'Confirmed', format('Confirmed, got %s', result);
  -- What the old procedure stored: 100 as pesos.
  cmd := sae_command_request(company_id, source_id, 'salesOrder', order_id, 'update',
    '{"amount": "100", "currency": "USD", "lineCount": "1"}');
  result := sae_command_confirm(company_id, cmd, ' P0000900',
    sae_read_back('{"IMPORTE": "100", "TIPCAMB": "1", "NUM_MONED": "1"}', 1));
  ASSERT result = 'Mismatch', format('100 pesos is not 100 dollars, got %s', result);
  RAISE NOTICE 'PASS 100 USD to SAE and back is still 100 USD';

  -- ── 2. Stale rates ────────────────────────────────────────────────────────
  -- The only USD rate is the factory one (published 2026-09-01).
  ASSERT NOT exchange_rate_is_current(company_id, 'USD'), 'the factory rate is stale';
  ASSERT exchange_rate_is_current(company_id, 'MXN'), 'the base currency is always current';
  INSERT INTO quote ("quoteId", "companyId", "customerId", "currencyCode", "exchangeRate", "exchangeRateUpdatedAt", "createdBy")
    VALUES ('Q-USD-' || id(), company_id, customer_id, 'USD', 0.054, now(), 'system') RETURNING id INTO quote_id;
  BEGIN
    UPDATE quote SET status = 'Approved' WHERE id = quote_id;
    RAISE EXCEPTION 'a quote with a stale rate was approved';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'EXCHANGE_RATE_STALE%' THEN RAISE; END IF;
  END;
  BEGIN
    UPDATE "salesOrder" SET status = 'Confirmed' WHERE id = order_id;
    RAISE EXCEPTION 'a pedido with a stale rate was confirmed';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'EXCHANGE_RATE_STALE%' THEN RAISE; END IF;
  END;
  -- A rate the company pinned today is current; a document whose rate was
  -- taken long ago is still refused.
  INSERT INTO "exchangeRateOverride" ("companyId", "currencyCode", rate, "createdBy")
    VALUES (company_id, 'USD', 0.0549, 'system');
  ASSERT exchange_rate_is_current(company_id, 'USD'), 'a rate pinned today is current';
  UPDATE quote SET "exchangeRateUpdatedAt" = now() - interval '30 days' WHERE id = quote_id;
  BEGIN
    UPDATE quote SET status = 'Approved' WHERE id = quote_id;
    RAISE EXCEPTION 'a quote whose rate was taken 30 days ago was approved';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE quote SET "exchangeRateUpdatedAt" = now(), status = 'Approved' WHERE id = quote_id;
  UPDATE "salesOrder" SET "exchangeRateUpdatedAt" = now(), status = 'Confirmed' WHERE id = order_id;
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", "createdBy")
    VALUES ('SO-MXN-' || id(), company_id, customer_id, 'MXN', 'system') RETURNING id INTO base_order;
  UPDATE "salesOrder" SET status = 'Confirmed' WHERE id = base_order;
  RAISE NOTICE 'PASS a stale or factory rate cannot be approved';

  -- ── 3. Down payments ──────────────────────────────────────────────────────
  INSERT INTO "salesOrderDownPayment" ("companyId", "salesOrderId", amount, "paymentDate", "receiptPath", "receiptMimeType", "currencyCode", "exchangeRate", "createdBy")
    VALUES (company_id, order_id, 9250, CURRENT_DATE, 'r.pdf', 'application/pdf', 'MXN', 1, 'system') RETURNING id INTO dp_id;
  ASSERT (SELECT "currencyCode" FROM "salesOrderDownPayment" WHERE id = dp_id) = 'MXN', 'the payment keeps pesos';
  ASSERT (SELECT "currencyCode" FROM "salesOrder" WHERE id = order_id) = 'USD', 'the pedido keeps dollars';
  INSERT INTO "salesOrderDownPayment" ("companyId", "salesOrderId", amount, "paymentDate", "receiptPath", "receiptMimeType", "createdBy")
    VALUES (company_id, order_id, 50, CURRENT_DATE, 'r.pdf', 'application/pdf', 'system') RETURNING id INTO dp_id;
  ASSERT (SELECT "currencyCode" = 'USD' AND "exchangeRate" = 0.0549
          FROM "salesOrderDownPayment" WHERE id = dp_id), 'one without a currency takes the pedido''s, at today''s rate';
  RAISE NOTICE 'PASS a down payment keeps its own currency and rate';
END
$proof$;
ROLLBACK;
