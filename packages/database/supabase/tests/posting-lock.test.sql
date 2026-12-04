-- A company whose books another system keeps posts nothing here
-- (20261204031827_posting-lock):
--   1. inserts into journal, journalLine, itemLedger and costLedger refuse, and
--      so do updates that post an existing row;
--   2. accounting cannot be set up;
--   3. an employee cannot turn the lock off;
--   4. another company posts as before.
-- Run from the repository root against an existing migrated local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 \
--   -f packages/database/supabase/tests/posting-lock.test.sql
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_id text; locked_id text; open_id text; c text;
  cash_id text; draft_id text; open_journal text; line_id text; item_row text;
  item_id text; open_item text; ledger_id text; cost_id text;
  stmt text;
BEGIN
  INSERT INTO "companyGroup" (name, "createdBy")
    VALUES ('Posting lock ' || id(), 'system') RETURNING id INTO group_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Posting lock', group_id, 'USD', 'America/New_York') RETURNING id INTO locked_id;
  INSERT INTO company (name, "companyGroupId", "baseCurrencyCode", timezone)
    VALUES ('Posting open', group_id, 'USD', 'America/New_York') RETURNING id INTO open_id;
  INSERT INTO "companySettings" (id) VALUES (locked_id), (open_id) ON CONFLICT (id) DO NOTHING;
  INSERT INTO account (name, class, "accountType", "incomeBalance", "isGroup", "companyGroupId", "createdBy")
    VALUES ('Cash', 'Asset', 'Bank', 'Balance Sheet', false, group_id, 'system')
    RETURNING id INTO cash_id;

  -- Rows that exist before the lock, in both companies.
  FOREACH c IN ARRAY ARRAY[locked_id, open_id] LOOP
    INSERT INTO item (name, "readableId", type, "itemTrackingType", "replenishmentSystem", "defaultMethodType", "unitOfMeasureCode", "companyId", "createdBy")
      VALUES ('Posting lock item', 'PL-' || id(), 'Part', 'Inventory', 'Buy', 'Pull from Inventory', NULL, c, 'system')
      RETURNING id INTO item_row;
    INSERT INTO journal ("journalEntryId", "companyId", "postingDate", status, "sourceType", "createdBy")
      VALUES ('PL-' || id(), c, DATE '2026-09-15', 'Draft', 'Manual', 'system') RETURNING id INTO draft_id;
    INSERT INTO "journalLine" ("journalId", "accountId", amount, description, "journalLineReference", "companyId")
      VALUES (draft_id, cash_id, 10, 'line', id(), c) RETURNING id INTO line_id;
    INSERT INTO "itemLedger" ("postingDate", "entryType", "itemId", quantity, "companyId", "createdBy")
      VALUES (DATE '2026-09-15', 'Positive Adjmt.', item_row, 5, c, 'system') RETURNING id INTO ledger_id;
    INSERT INTO "costLedger" ("postingDate", "itemLedgerType", "costLedgerType", "itemId", quantity, cost, "companyId")
      VALUES (DATE '2026-09-15', 'Positive Adjmt.', 'Direct Cost', item_row, 5, 50, c) RETURNING id INTO cost_id;
    IF c = locked_id THEN item_id := item_row;
      CREATE TEMP TABLE pl ON COMMIT DROP AS SELECT draft_id AS journal, line_id AS line, ledger_id AS ledger, cost_id AS cost;
    ELSE open_item := item_row; open_journal := draft_id; END IF;
  END LOOP;

  UPDATE "companySettings" SET "postingLocked" = true WHERE id = locked_id;

  -- ── 1. Every write that posts refuses in the locked company ───────────────
  FOREACH stmt IN ARRAY ARRAY[
    format('INSERT INTO journal ("journalEntryId", "companyId", "postingDate", status, "sourceType", "createdBy") VALUES (%L, %L, ''2026-09-15'', ''Draft'', ''Manual'', ''system'')', 'PL-' || id(), locked_id),
    format('INSERT INTO journal ("journalEntryId", "companyId", "postingDate", status, "sourceType", "createdBy") VALUES (%L, %L, ''2026-09-15'', ''Provisional'', ''Sales Invoice'', ''system'')', 'PL-' || id(), locked_id),
    format('INSERT INTO "journalLine" ("journalId", "accountId", amount, description, "journalLineReference", "companyId") VALUES (%L, %L, 1, ''x'', %L, %L)', (SELECT journal FROM pl), cash_id, id(), locked_id),
    -- A line that names the open company inside the locked company's journal.
    format('INSERT INTO "journalLine" ("journalId", "accountId", amount, description, "journalLineReference", "companyId") VALUES (%L, %L, 1, ''x'', %L, %L)', (SELECT journal FROM pl), cash_id, id(), open_id),
    format('INSERT INTO "itemLedger" ("postingDate", "entryType", "itemId", quantity, "companyId", "createdBy") VALUES (''2026-09-15'', ''Positive Adjmt.'', %L, 1, %L, ''system'')', item_id, locked_id),
    format('INSERT INTO "costLedger" ("postingDate", "itemLedgerType", "costLedgerType", "itemId", quantity, cost, "companyId") VALUES (''2026-09-15'', ''Positive Adjmt.'', ''Direct Cost'', %L, 1, 1, %L)', item_id, locked_id),
    format('UPDATE journal SET status = ''Posted'' WHERE id = %L', (SELECT journal FROM pl)),
    format('UPDATE "journalLine" SET amount = 99 WHERE id = %L', (SELECT line FROM pl)),
    format('UPDATE "itemLedger" SET quantity = 99 WHERE id = %L', (SELECT ledger FROM pl)),
    format('UPDATE "costLedger" SET "remainingQuantity" = 1 WHERE id = %L', (SELECT cost FROM pl))
  ] LOOP
    BEGIN
      EXECUTE stmt;
      RAISE EXCEPTION 'Not refused: %', stmt;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Posting is locked%' THEN RAISE; END IF;
    END;
  END LOOP;
  RAISE NOTICE 'PASS 10 posting writes refuse in a locked company';

  -- ── 2. Accounting cannot be set up ────────────────────────────────────────
  FOREACH stmt IN ARRAY ARRAY['"accountingActivatedAt" = now()', '"accountingCutoverDate" = DATE ''2026-09-01''', '"accountingEnabled" = true'] LOOP
    BEGIN
      EXECUTE format('UPDATE "companySettings" SET %s WHERE id = %L', stmt, locked_id);
      RAISE EXCEPTION 'Not refused: %', stmt;
    EXCEPTION WHEN raise_exception THEN
      IF SQLERRM NOT LIKE 'Accounting cannot be set up%' THEN RAISE; END IF;
    END;
  END LOOP;
  RAISE NOTICE 'PASS accounting cannot be set up in a locked company';

  -- A setting that is not accounting still saves.
  UPDATE "companySettings" SET "serviceLaborCostRate" = 12 WHERE id = locked_id;

  -- ── 3. An employee cannot change the lock ─────────────────────────────────
  -- The guard is under test, not RLS: with RLS on, the row is invisible here and
  -- the case would pass with no guard at all.
  ALTER TABLE "companySettings" DISABLE ROW LEVEL SECURITY;
  PERFORM set_config('role', 'authenticated', true);
  BEGIN
    UPDATE "companySettings" SET "postingLocked" = false WHERE id = locked_id;
    RAISE EXCEPTION 'An employee unlocked posting';
  EXCEPTION WHEN insufficient_privilege THEN
    IF SQLERRM NOT LIKE 'The posting lock%' THEN RAISE; END IF;
  END;
  PERFORM set_config('role', 'postgres', true);
  ALTER TABLE "companySettings" ENABLE ROW LEVEL SECURITY;
  ASSERT (SELECT "postingLocked" FROM "companySettings" WHERE id = locked_id), 'Still locked';
  RAISE NOTICE 'PASS an employee cannot unlock posting';

  -- ── 4. The other company posts as before ──────────────────────────────────
  UPDATE journal SET status = 'Posted' WHERE id = open_journal;
  INSERT INTO "itemLedger" ("postingDate", "entryType", "itemId", quantity, "companyId", "createdBy")
    VALUES (DATE '2026-09-15', 'Positive Adjmt.', open_item, 1, open_id, 'system');
  -- And the locked one posts again once the server opens it.
  UPDATE "companySettings" SET "postingLocked" = false WHERE id = locked_id;
  UPDATE "journalLine" SET amount = 11 WHERE id = (SELECT line FROM pl);
  RAISE NOTICE 'PASS the lock is per company and reversible by the server';
END
$proof$;
ROLLBACK;
