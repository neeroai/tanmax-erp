-- A company whose books are kept by another system (its fiscal ERP) must not
-- post here. The lock is per company, off by default, and lives in the
-- database because postings come from many modules, SQL functions and jobs.
-- Hiding the screens would leave every other path open.

ALTER TABLE "companySettings"
  ADD COLUMN IF NOT EXISTS "postingLocked" BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN "companySettings"."postingLocked" IS
  'Another system keeps this company''s books: nothing may write journal, journalLine, itemLedger or costLedger rows, and accounting cannot be set up. Only the server changes it.';

-- SECURITY DEFINER: a caller who cannot read companySettings must not read the
-- lock as open.
CREATE OR REPLACE FUNCTION public.check_posting_locked()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_locked BOOLEAN;
BEGIN
  SELECT bool_or(cs."postingLocked") INTO v_locked
  FROM "companySettings" cs
  WHERE cs."id" = NEW."companyId"
     OR (TG_OP = 'UPDATE' AND cs."id" = OLD."companyId");

  -- A line names its own company, and no constraint ties it to the company of
  -- its journal.
  IF v_locked IS NOT TRUE AND TG_TABLE_NAME = 'journalLine' THEN
    SELECT bool_or(cs."postingLocked") INTO v_locked
    FROM "journal" j
    JOIN "companySettings" cs ON cs."id" = j."companyId"
    WHERE j."id" = NEW."journalId";
  END IF;

  IF v_locked THEN
    RAISE EXCEPTION 'Posting is locked: another system keeps the books of this company'
      USING HINT = TG_TABLE_NAME;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "journal_posting_locked" ON "journal";
CREATE TRIGGER "journal_posting_locked"
  BEFORE INSERT OR UPDATE OF "status", "postingDate", "accountingPeriodId", "companyId"
  ON "journal" FOR EACH ROW EXECUTE FUNCTION public.check_posting_locked();

DROP TRIGGER IF EXISTS "journalLine_posting_locked" ON "journalLine";
CREATE TRIGGER "journalLine_posting_locked"
  BEFORE INSERT OR UPDATE OF "journalId", "accountId", "amount", "quantity", "companyId"
  ON "journalLine" FOR EACH ROW EXECUTE FUNCTION public.check_posting_locked();

-- The FK SET NULL columns (location, storage unit, tracked entity) are left
-- out: deleting a master record does not post.
DROP TRIGGER IF EXISTS "itemLedger_posting_locked" ON "itemLedger";
CREATE TRIGGER "itemLedger_posting_locked"
  BEFORE INSERT OR UPDATE OF "itemId", "quantity", "postingDate", "entryType", "companyId"
  ON "itemLedger" FOR EACH ROW EXECUTE FUNCTION public.check_posting_locked();

DROP TRIGGER IF EXISTS "costLedger_posting_locked" ON "costLedger";
CREATE TRIGGER "costLedger_posting_locked"
  BEFORE INSERT OR UPDATE OF "itemId", "quantity", "cost", "nominalCost", "remainingQuantity", "postingDate", "companyId"
  ON "costLedger" FOR EACH ROW EXECUTE FUNCTION public.check_posting_locked();

-- The lock itself: only the server turns it on or off, and while it is on
-- accounting cannot be set up (the cutover has no way back).
CREATE OR REPLACE FUNCTION public.guard_company_settings_posting_lock()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated')
     AND NEW."postingLocked" IS DISTINCT FROM
       (CASE WHEN TG_OP = 'UPDATE' THEN OLD."postingLocked" ELSE false END) THEN
    RAISE EXCEPTION 'The posting lock can only be changed by the server'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW."postingLocked" AND TG_OP = 'UPDATE' AND (
       NEW."accountingActivatedAt" IS DISTINCT FROM OLD."accountingActivatedAt"
       OR NEW."accountingCutoverDate" IS DISTINCT FROM OLD."accountingCutoverDate"
       OR (NEW."accountingEnabled" AND NOT OLD."accountingEnabled")) THEN
    RAISE EXCEPTION 'Accounting cannot be set up: another system keeps the books of this company';
  END IF;
  IF NEW."postingLocked" AND TG_OP = 'INSERT' AND (
       NEW."accountingActivatedAt" IS NOT NULL
       OR NEW."accountingCutoverDate" IS NOT NULL
       OR NEW."accountingEnabled") THEN
    RAISE EXCEPTION 'Accounting cannot be set up: another system keeps the books of this company';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "companySettings_posting_lock" ON "companySettings";
CREATE TRIGGER "companySettings_posting_lock"
  BEFORE INSERT OR UPDATE ON "companySettings"
  FOR EACH ROW EXECUTE FUNCTION public.guard_company_settings_posting_lock();
