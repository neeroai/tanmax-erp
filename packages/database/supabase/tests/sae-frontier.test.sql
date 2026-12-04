-- What comes from SAE, read only (20261204090000_sae-frontier, decisions d07,
-- d08 and d10, Javier 2026-12-04): invoices, stamps, charges and payments land
-- in saeInbound and are read through views; nothing goes into Carbon's
-- invoice or payment tables.
--   1. a charge «pedido facturado» (concept 28) is not a collection;
--   2. an old version that arrives late does not overwrite the new one;
--   3. on the same cut, the total per account and currency matches or opens
--      one difference, which a later matching cut resolves;
--   4. an invoice reads back in its own currency, cancelled by its stamp,
--      with its taxes; employees cannot write any of it.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-frontier.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; source_id text; n int; landed int;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('SAE frontier ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE frontier', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-front-' || id(), 'Sae7') RETURNING id INTO source_id;

  landed := sae_inbound_apply(company_id, source_id, '[
    {"table": "CONC01", "key": "10", "version": "2026-01-01T00:00:00Z", "data": {"NUM_CPTO": 10, "DESCR": "Efectivo", "ES_FMA_PAG": "S", "TIPO": "A"}},
    {"table": "CONC01", "key": "17", "version": "2026-01-01T00:00:00Z", "data": {"NUM_CPTO": 17, "DESCR": "Aplic. Anticipo", "ES_FMA_PAG": "N", "TIPO": "A"}},
    {"table": "CONC01", "key": "28", "version": "2026-01-01T00:00:00Z", "data": {"NUM_CPTO": 28, "DESCR": "Pedido Facturado", "ES_FMA_PAG": "N", "TIPO": "A"}},
    {"table": "CUEN_M01", "key": "C1|P0001|27|1", "version": "2026-02-01T00:00:00Z", "data": {"CVE_CLIE": "     C1", "REFER": "P0001", "NUM_CPTO": 27, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 2, "IMPORTE": 1850, "IMPMON_EXT": 100, "TCAMBIO": 18.5}},
    {"table": "CUEN_M01", "key": "C1|F0001|1|1", "version": "2026-02-02T00:00:00Z", "data": {"CVE_CLIE": "     C1", "REFER": "F0001", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 2, "IMPORTE": 1850, "IMPMON_EXT": 100, "TCAMBIO": 18.5}},
    {"table": "CUEN_DET01", "key": "C1|P0001|27|1|1|F0001", "version": null, "data": {"CVE_CLIE": "     C1", "REFER": "P0001", "ID_MOV": 27, "NUM_CARGO": 1, "NO_PARTIDA": 1, "DOCTO": "F0001", "NUM_CPTO": 28, "SIGNO": -1, "NUM_MONED": 2, "IMPORTE": 1850, "IMPMON_EXT": 100, "TCAMBIO": 18.5}},
    {"table": "CUEN_DET01", "key": "C1|F0001|1|1|1|R1", "version": "2026-02-03T00:00:00Z", "data": {"CVE_CLIE": "     C1", "REFER": "F0001", "ID_MOV": 1, "NUM_CARGO": 1, "NO_PARTIDA": 1, "DOCTO": "R1", "NUM_CPTO": 10, "SIGNO": -1, "NUM_MONED": 2, "IMPORTE": 740, "IMPMON_EXT": 40, "TCAMBIO": 18.5}},
    {"table": "CUEN_M01", "key": "C2|F0002|1|1", "version": "2026-02-02T00:00:00Z", "data": {"CVE_CLIE": "     C2", "REFER": "F0002", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 1, "IMPORTE": 5000, "IMPMON_EXT": 5000, "TCAMBIO": 1}},
    {"table": "FACTF01", "key": "F0001", "version": "2026-02-02T00:00:00Z", "data": {"CVE_DOC": "F0001", "CVE_CLPV": "     C1", "CVE_PEDI": "P0001", "STATUS": "E", "NUM_MONED": 2, "TIPCAMB": 18.5, "IMPORTE": 116, "IMP_TOT4": 16, "IMP_TOT1": 0, "FECHA_DOC": "2026-02-02", "FECHA_VEN": "2026-03-02", "RFC": "CNO010101AB1"}},
    {"table": "CFDI01", "key": "F|F0001|U-1", "version": null, "data": {"TIPO_DOC": "F", "CVE_DOC": "F0001", "UUID": "U-1", "FECHA_CERT": "2026-02-02T10:00:00"}}
  ]');
  ASSERT landed = 10, format('10 rows land, got %s', landed);

  -- ── 1. Concept 28 is not a collection ─────────────────────────────────────
  ASSERT (SELECT "kind" FROM "saeReceivable" WHERE "companyId" = company_id AND "concept" = 28) = 'invoicedOrder', 'concept 28 kind';
  ASSERT NOT (SELECT "countsAsCollection" FROM "saeReceivable" WHERE "companyId" = company_id AND "concept" = 28), 'concept 28 is no collection';
  ASSERT (SELECT "countsAsCollection" FROM "saeReceivable" WHERE "companyId" = company_id AND "concept" = 10), 'cash is a collection';
  ASSERT (SELECT sum("amount") FROM "saeReceivable" WHERE "companyId" = company_id AND "countsAsCollection") = 40,
    format('collected 40 USD, got %s', (SELECT sum("amount") FROM "saeReceivable" WHERE "companyId" = company_id AND "countsAsCollection"));
  ASSERT EXISTS (SELECT 1 FROM "saeDocumentLink" WHERE "companyId" = company_id AND "orderKey" = 'P0001' AND "invoiceKey" = 'F0001'),
    'the pedido links to its invoice';
  RAISE NOTICE 'PASS a charge «pedido facturado» is not a collection';

  -- ── 2. Versions ───────────────────────────────────────────────────────────
  landed := sae_inbound_apply(company_id, source_id, '[
    {"table": "CUEN_M01", "key": "C2|F0002|1|1", "version": "2026-01-15T00:00:00Z", "data": {"CVE_CLIE": "     C2", "REFER": "F0002", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 1, "IMPORTE": 1, "IMPMON_EXT": 1, "TCAMBIO": 1}},
    {"table": "CUEN_M01", "key": "C2|F0002|1|1", "version": null, "data": {"CVE_CLIE": "     C2", "REFER": "F0002", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 1, "IMPORTE": 2, "IMPMON_EXT": 2, "TCAMBIO": 1}},
    {"table": "CFDI01", "key": "F|F0001|U-1", "version": null, "data": {"TIPO_DOC": "F", "CVE_DOC": "F0001", "UUID": "U-1", "FECHA_CERT": "2026-02-02T10:00:00", "FECHA_CANCELA": "2026-02-20T09:00:00"}}
  ]');
  ASSERT landed = 1, format('only the stamp without version lands, got %s', landed);
  ASSERT (SELECT "amount" FROM "saeReceivable" WHERE "companyId" = company_id AND "customerKey" = '     C2') = 5000, 'the newer charge stays';
  RAISE NOTICE 'PASS an old version that arrives late does not overwrite the new one';

  -- ── 3. Totals per account and currency ────────────────────────────────────
  -- C1 owes 100 + 100 - 100 (invoiced) - 40 (paid) = 60 USD; C2 owes 5000 MXN.
  n := sae_receivable_reconcile(company_id, source_id, 'cut-1', '[
    {"account": "C1", "currency": "USD", "balance": "60.00"},
    {"account": "     C2", "currency": "MXN", "balance": "5000"}]');
  ASSERT n = 0, format('the cut matches, got %s differences', n);
  n := sae_receivable_reconcile(company_id, source_id, 'cut-2', '[
    {"account": "     C1", "currency": "USD", "balance": "75"},
    {"account": "     C2", "currency": "MXN", "balance": "5000"}]');
  ASSERT n = 1, format('one difference, got %s', n);
  PERFORM sae_receivable_reconcile(company_id, source_id, 'cut-2', '[{"account": "     C1", "currency": "USD", "balance": "75"}]');
  SELECT count(*) INTO n FROM "saeReconciliation"
    WHERE "companyId" = company_id AND "recordType" = 'saeAccount' AND status = 'Open';
  ASSERT n = 1, format('the same difference twice is one, got %s', n);
  ASSERT (SELECT differences->'balance'->>'actual' FROM "saeReconciliation"
          WHERE "companyId" = company_id AND "recordType" = 'saeAccount') = '60', 'the difference says what we hold';
  PERFORM sae_receivable_reconcile(company_id, source_id, 'cut-3', '[{"account": "     C1", "currency": "USD", "balance": "60"}]');
  ASSERT (SELECT status FROM "saeReconciliation" WHERE "companyId" = company_id AND "recordType" = 'saeAccount') = 'Resolved',
    'a later matching cut resolves it';
  RAISE NOTICE 'PASS the total per account and currency matches or opens a difference';

  -- ── 4. Invoices and access ────────────────────────────────────────────────
  ASSERT (SELECT "currencyCode" = 'USD' AND "amount" = 116 AND "cancelled" AND "uuid" = 'U-1' AND "orderKey" = 'P0001'
          FROM "saeFiscalDocument" WHERE "companyId" = company_id AND "saeKey" = 'F0001'), 'invoice in its own currency, cancelled by its stamp';
  ASSERT (SELECT count(*) FROM "saeFiscalTax" WHERE "companyId" = company_id AND "saeKey" = 'F0001') = 1, 'one non-zero tax slot';
  ASSERT (SELECT "amount" FROM "saeFiscalTax" WHERE "companyId" = company_id AND "slot" = 4) = 16, 'tax in USD';
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    PERFORM sae_inbound_apply(company_id, source_id, '[]');
    RAISE EXCEPTION 'an employee applied SAE rows';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO "saeInbound" ("companyId", "sourceId", "saeTable", "saeRowKey", data) VALUES (company_id, source_id, 'FACTF01', 'x', '{}');
    RAISE EXCEPTION 'an employee wrote an SAE row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'PASS invoices read in their own currency and only the server writes';
END
$proof$;
ROLLBACK;
