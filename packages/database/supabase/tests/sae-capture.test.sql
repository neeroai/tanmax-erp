-- Capturing the key SAE gave a document (20261204100100_sae-capture, card
-- #757): the document is read from the SAE copy, never typed by the person.
--   1. a pedido's key confirms only when the copy's document matches, and a
--      key the copy does not have yet is refused with a clear message;
--   2. a customer's key links when the copy has that account, and is refused
--      when its RFC is another one;
--   3. a quote cannot be confirmed yet: the copy carries no quote lines.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-capture.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; source_id text; customer_id text; other_id text;
  item_id text; order_id text; quote_id text; result text;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('SAE capture ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE capture', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-cap-' || id(), 'Sae7') RETURNING id INTO source_id;
  INSERT INTO customer (name, "readableId", "companyId", "createdBy")
    VALUES ('Cliente', 'C-1', company_id, 'system') RETURNING id INTO customer_id;
  INSERT INTO customer (name, "readableId", "companyId", "createdBy")
    VALUES ('Otro', 'C-2', company_id, 'system') RETURNING id INTO other_id;
  INSERT INTO "customerFiscalProfile" ("companyId", "customerId", rfc, "legalName", "taxRegime", "cfdiUse", "postalCode", "createdBy")
    VALUES (company_id, other_id, 'OTR010101AB1', 'Otro SA', '601', 'G03', '64000', 'system');
  PERFORM sae_inbound_apply(company_id, source_id, '[
    {"table": "CLIE01", "key": "      C1", "version": "2026-01-01T00:00:00Z", "data": {"CLAVE": "      C1", "NOMBRE": "Cliente", "RFC": "CLI010101AB1"}},
    {"table": "FACTP01", "key": " P0000777", "version": "2026-02-01T00:00:00Z", "data": {"CVE_DOC": " P0000777", "NUM_MONED": 1, "TIPCAMB": 1, "IMPORTE": 1160}},
    {"table": "PAR_FACTP01", "key": " P0000777|1", "version": "2026-02-01T00:00:00Z", "data": {"CVE_DOC": " P0000777", "NUM_PAR": 1}},
    {"table": "FACTP01", "key": " P0000778", "version": "2026-02-01T00:00:00Z", "data": {"CVE_DOC": " P0000778", "NUM_MONED": 1, "TIPCAMB": 1, "IMPORTE": 999}},
    {"table": "PAR_FACTP01", "key": " P0000778|1", "version": "2026-02-01T00:00:00Z", "data": {"CVE_DOC": " P0000778", "NUM_PAR": 1}}
  ]');

  -- ── 2. Customers ──────────────────────────────────────────────────────────
  ASSERT sae_capture_key(company_id, source_id, 'customer', customer_id, '      C1') = 'Confirmed', 'the copy has the account';
  ASSERT EXISTS (SELECT 1 FROM "saeKey" WHERE "recordId" = customer_id AND "saeKey" = '      C1'), 'the key is linked exactly';
  BEGIN
    PERFORM sae_capture_key(company_id, source_id, 'customer', other_id, '      C1');
    RAISE EXCEPTION 'an account with another RFC was linked';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'SAE_RFC_DIFFERS%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS a customer key links when the copy has the account and its RFC agrees';

  -- ── 1. Pedidos ────────────────────────────────────────────────────────────
  INSERT INTO item ("readableId", name, type, "replenishmentSystem", "itemTrackingType", "companyId", "createdBy")
    VALUES ('T-1', 'Persiana', 'Part', 'Buy', 'Inventory', company_id, 'system') RETURNING id INTO item_id;
  INSERT INTO "salesOrder" ("salesOrderId", "companyId", "customerId", "currencyCode", "exchangeRate", status, "createdBy")
    VALUES ('SO-C-' || id(), company_id, customer_id, 'MXN', 1, 'Confirmed', 'system') RETURNING id INTO order_id;
  INSERT INTO "salesOrderLine" ("salesOrderId", "salesOrderLineType", "itemId", "companyId", "saleQuantity", "unitPrice", "taxPercent", "createdBy")
    VALUES (order_id, 'Part', item_id, company_id, 2, 500, 0.16, 'system');
  BEGIN
    PERFORM sae_capture_key(company_id, source_id, 'salesOrder', order_id, ' P0000777');
    RAISE EXCEPTION 'a pedido that was not released took a key';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'SAE_NOT_RELEASED%' THEN RAISE; END IF;
  END;
  PERFORM sae_release_order(company_id, order_id, source_id);
  BEGIN
    PERFORM sae_capture_key(company_id, source_id, 'salesOrder', order_id, ' P0000999');
    RAISE EXCEPTION 'a key the copy does not have was taken';
  EXCEPTION WHEN check_violation THEN
    IF SQLERRM NOT LIKE 'SAE_NOT_IN_COPY%' THEN RAISE; END IF;
  END;
  ASSERT sae_capture_key(company_id, source_id, 'salesOrder', order_id, ' P0000778') = 'Mismatch', 'another document';
  ASSERT sae_capture_key(company_id, source_id, 'salesOrder', order_id, ' P0000777') = 'Confirmed', 'the right one';
  RAISE NOTICE 'PASS a pedido key confirms only against the copy''s document';

  -- ── 3. Quotes ─────────────────────────────────────────────────────────────
  INSERT INTO quote ("quoteId", "companyId", "customerId", "currencyCode", status, "createdBy")
    VALUES ('Q-' || id(), company_id, customer_id, 'MXN', 'Approved', 'system') RETURNING id INTO quote_id;
  BEGIN
    PERFORM sae_capture_key(company_id, source_id, 'quote', quote_id, ' C0000001');
    RAISE EXCEPTION 'a quote was confirmed without its lines';
  EXCEPTION WHEN feature_not_supported THEN
    IF SQLERRM NOT LIKE 'SAE_QUOTE_LINES_NOT_COPIED%' THEN RAISE; END IF;
  END;
  RAISE NOTICE 'PASS a quote waits until the copy carries its lines';
END
$proof$;
ROLLBACK;
