-- The SAE copy pull (20261204122931_sae-copy-pull, card #767): the scheduled
-- job lands what NeeroSync wrote into public.sae_espejo, from a cursor kept on
-- the source.
--   1. rows older than the lag land, in key order; a newer row waits;
--   2. a second call with nothing new reads nothing;
--   3. a call stops at p_max_rows, says there is more, and the next resumes
--      after the last row, through rows sharing one timestamp;
--   4. a blank key is counted, not landed; a table not asked for is skipped;
--   5. an inactive source is refused.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/sae-copy-pull.test.sql
-- All fixtures (the copy's two tables included) are confined to the rolled-back
-- transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

-- The copy's tables, as NeeroSync created them in the Tanmax database
-- (columns read by the pull only).
CREATE TABLE IF NOT EXISTS public.sae_espejo (
  tabla text NOT NULL, llave text NOT NULL, version_sae timestamptz, datos jsonb,
  eliminado_at timestamptz, actualizado_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tabla, llave)
);
CREATE TABLE IF NOT EXISTS public.sae_sync_lotes (recibido_at timestamptz);
DELETE FROM public.sae_espejo;

DO $proof$
DECLARE
  group_id text; company_id text; source_id text; r jsonb;
  t0 timestamptz := now() - interval '2 hours';
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('SAE copy ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('SAE copy', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO "saeSource" ("companyId", name, "serverFingerprint", "databaseName")
    VALUES (company_id, 'Main', 'srv-copy-' || id(), 'Sae7') RETURNING id INTO source_id;

  INSERT INTO public.sae_espejo (tabla, llave, version_sae, datos, actualizado_at) VALUES
    ('CONC01', '10', '2026-01-01', '{"NUM_CPTO": 10, "DESCR": "Efectivo", "ES_FMA_PAG": "S", "TIPO": "A"}', t0),
    ('CONC01', '17', '2026-01-01', '{"NUM_CPTO": 17, "DESCR": "Aplic. Anticipo", "ES_FMA_PAG": "N", "TIPO": "A"}', t0),
    ('CONC01', '28', '2026-01-01', '{"NUM_CPTO": 28, "DESCR": "Pedido Facturado", "ES_FMA_PAG": "N", "TIPO": "A"}', t0),
    ('CONC01', '  ', '2026-01-01', '{"NUM_CPTO": 0}', t0),
    ('VEND01', 'V1', '2026-01-01', '{"CVE_VEND": "V1"}', t0),
    ('CUEN_M01', 'C2|F0002|1|1', '2026-02-02', '{"CVE_CLIE": "     C2", "REFER": "F0002", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 1, "IMPORTE": 5000, "IMPMON_EXT": 5000, "TCAMBIO": 1}', t0 + interval '1 minute'),
    ('CUEN_M01', 'C3|F0003|1|1', '2026-02-03', '{"CVE_CLIE": "     C3", "REFER": "F0003", "NUM_CPTO": 1, "NUM_CARGO": 1, "SIGNO": 1, "NUM_MONED": 1, "IMPORTE": 700, "IMPMON_EXT": 700, "TCAMBIO": 1}', now() - interval '1 minute');

  -- ── 3 + 4. Paging through one timestamp; blank key; table not asked ──────
  r := sae_pull_from_copy(company_id, source_id, ARRAY['CONC01', 'CUEN_M01'], 3, 2);
  ASSERT (r->>'read')::int = 3, format('the first call reads 3, got %s', r);
  ASSERT (r->>'more')::boolean, 'the first call says there is more';
  ASSERT (r->>'withoutKey')::int = 1, format('the blank key (first in key order) is counted, got %s', r);
  ASSERT (r->>'landed')::int = 2, format('two concepts land, got %s', r);
  ASSERT (r#>>'{cursor,llave}') = '17', format('the cursor stops on CONC01/17, got %s', r);

  r := sae_pull_from_copy(company_id, source_id, ARRAY['CONC01', 'CUEN_M01'], 3, 2);
  ASSERT (r->>'read')::int = 2, format('the second call reads the last concept and the charge, got %s', r);
  ASSERT NOT (r->>'more')::boolean, 'nothing more';
  ASSERT (SELECT count(*) FROM "saeInbound" WHERE "companyId" = company_id AND "saeTable" = 'CONC01') = 3,
    'the three keyed concepts landed once each';
  ASSERT NOT EXISTS (SELECT 1 FROM "saeInbound" WHERE "companyId" = company_id AND "saeTable" = 'VEND01'),
    'a table not asked for is skipped';
  RAISE NOTICE 'PASS a call stops at its limit and the next resumes after its last row';

  -- ── 1. The lag ────────────────────────────────────────────────────────────
  ASSERT (SELECT "amount" FROM "saeReceivable" WHERE "companyId" = company_id AND "customerKey" = '     C2') = 5000,
    'the charge older than the lag landed';
  ASSERT NOT EXISTS (SELECT 1 FROM "saeReceivable" WHERE "companyId" = company_id AND "customerKey" = '     C3'),
    'the charge inside the lag waits';
  RAISE NOTICE 'PASS a row newer than the lag waits for a later call';

  -- ── 2. Nothing new ────────────────────────────────────────────────────────
  r := sae_pull_from_copy(company_id, source_id, ARRAY['CONC01', 'CUEN_M01']);
  ASSERT (r->>'read')::int = 0, format('nothing new to read, got %s', r);
  r := sae_pull_from_copy(company_id, source_id, ARRAY['CONC01', 'CUEN_M01'], 20000, 1000, interval '0 seconds');
  ASSERT (r->>'read')::int = 1 AND (r->>'landed')::int = 1, format('with no lag the waiting charge lands, got %s', r);
  RAISE NOTICE 'PASS a second call with nothing new reads nothing';

  -- ── 5. Inactive source ────────────────────────────────────────────────────
  UPDATE "saeSource" SET active = false WHERE id = source_id AND "companyId" = company_id;
  BEGIN
    PERFORM sae_pull_from_copy(company_id, source_id, ARRAY['CONC01']);
    RAISE EXCEPTION 'an inactive source must be refused';
  EXCEPTION WHEN no_data_found THEN
    RAISE NOTICE 'PASS an inactive source is refused';
  END;
END
$proof$;

ROLLBACK;
