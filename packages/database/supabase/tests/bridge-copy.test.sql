-- One-way bridge, receiving side (20261204070000_bridge-copy, decision d13,
-- Javier 2026-12-04): each change read from another system's bridge_outbox
-- lands once.
--   1. a batch lands and moves the cursor;
--   2. the same batch again changes nothing;
--   3. an update and a delete replace the row; an older change never wins;
--   4. a truncate marks the whole table deleted;
--   5. companies and sources stay apart, and only the server writes.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/bridge-copy.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; company_id text; other_id text; cursor_at bigint; n int;
  first_batch jsonb := '[
    {"seq": 1, "table": "sessions", "op": "I", "pk": {"id": "s1"}, "row": {"id": "s1", "name": "a"}},
    {"seq": 2, "table": "sessions", "op": "I", "pk": {"id": "s2"}, "row": {"id": "s2", "name": "b"}},
    {"seq": 4, "table": "cotizacion_planos", "op": "I", "pk": {"draft_id": "d", "attachment_id": "x"}, "row": {"note": "n"}}
  ]';
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy") VALUES ('Bridge ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Bridge', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO company_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Bridge other', group_id, 'MXN', 'America/Mexico_City') RETURNING id INTO other_id;

  -- ── 1. A batch lands ──────────────────────────────────────────────────────
  cursor_at := bridge_apply(company_id, 'origin', first_batch);
  ASSERT cursor_at = 4, format('cursor 4, got %s', cursor_at);
  SELECT count(*) INTO n FROM "bridgeRow" WHERE "companyId" = company_id;
  ASSERT n = 3, format('3 rows, got %s', n);
  ASSERT (SELECT "lastSeq" FROM "bridgeCursor" WHERE "companyId" = company_id AND source = 'origin') = 4, 'cursor kept';
  RAISE NOTICE 'PASS a batch lands and moves the cursor';

  -- ── 2. Twice ──────────────────────────────────────────────────────────────
  ASSERT bridge_apply(company_id, 'origin', first_batch) = 4, 'same cursor';
  SELECT count(*) INTO n FROM "bridgeRow" WHERE "companyId" = company_id;
  ASSERT n = 3, 'the same batch again adds nothing';
  RAISE NOTICE 'PASS the same batch twice lands once';

  -- ── 3. Update, delete, and an old change ─────────────────────────────────
  PERFORM bridge_apply(company_id, 'origin', '[
    {"seq": 5, "table": "sessions", "op": "U", "pk": {"id": "s1"}, "row": {"id": "s1", "name": "a2"}},
    {"seq": 6, "table": "sessions", "op": "D", "pk": {"id": "s2"}, "row": null},
    {"seq": 3, "table": "sessions", "op": "U", "pk": {"id": "s1"}, "row": {"id": "s1", "name": "stale"}}
  ]');
  ASSERT (SELECT "row"->>'name' FROM "bridgeRow" WHERE "companyId" = company_id AND "rowKey" = '{"id": "s1"}') = 'a2', 'update wins';
  ASSERT (SELECT deleted FROM "bridgeRow" WHERE "companyId" = company_id AND "rowKey" = '{"id": "s2"}'), 'delete marked';
  RAISE NOTICE 'PASS updates and deletes replace the row and an old change never wins';

  -- ── 4. Truncate ───────────────────────────────────────────────────────────
  PERFORM bridge_apply(company_id, 'origin', '[{"seq": 7, "table": "cotizacion_planos", "op": "T", "pk": {}, "row": null}]');
  ASSERT (SELECT bool_and(deleted) FROM "bridgeRow" WHERE "companyId" = company_id AND "tableName" = 'cotizacion_planos'), 'truncated';
  ASSERT NOT (SELECT deleted FROM "bridgeRow" WHERE "companyId" = company_id AND "rowKey" = '{"id": "s1"}'), 'other tables untouched';
  RAISE NOTICE 'PASS a truncate marks the whole table deleted';

  -- ── 5. Apart, and server only ─────────────────────────────────────────────
  ASSERT bridge_apply(other_id, 'origin', first_batch) = 4, 'other company starts from zero';
  ASSERT bridge_apply(company_id, 'second', first_batch) = 4, 'other source starts from zero';
  ASSERT (SELECT "row"->>'name' FROM "bridgeRow" WHERE "companyId" = company_id AND source = 'origin' AND "rowKey" = '{"id": "s1"}') = 'a2',
    'another source does not overwrite';
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    PERFORM bridge_apply(company_id, 'origin', '[]');
    RAISE EXCEPTION 'an employee applied a batch';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    INSERT INTO "bridgeRow" ("companyId", source, "tableName", "rowKey", seq) VALUES (company_id, 'origin', 't', '{}', 1);
    RAISE EXCEPTION 'an employee wrote a bridge row';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('role', 'postgres', true);
  RAISE NOTICE 'PASS companies and sources stay apart and only the server writes';
END
$proof$;
ROLLBACK;
