-- The follow-up of a quote the customer has (was it received, doubts, expected
-- close date) and its discard decided by an approver. The discard rule binds a
-- company only once it enables the quoteDiscard approval rule.

-- Insert only: the history follows the folio, so it survives a new revision.
CREATE TABLE IF NOT EXISTS "quoteFollowUp" (
    "id" TEXT NOT NULL DEFAULT id('qfu'),
    "companyId" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL REFERENCES "quote"("id") ON DELETE NO ACTION,
    "folio" TEXT NOT NULL,
    "received" BOOLEAN,
    "doubts" TEXT,
    "expectedCloseDate" DATE,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "quoteFollowUp_says_something_check" CHECK (
        "received" IS NOT NULL OR "doubts" IS NOT NULL OR "expectedCloseDate" IS NOT NULL),
    CONSTRAINT "quoteFollowUp_doubts_check" CHECK ("doubts" IS NULL OR btrim("doubts") <> '')
);

CREATE INDEX IF NOT EXISTS "quoteFollowUp_companyId_idx" ON "quoteFollowUp" ("companyId");
CREATE INDEX IF NOT EXISTS "quoteFollowUp_quoteId_idx" ON "quoteFollowUp" ("quoteId");
CREATE INDEX IF NOT EXISTS "quoteFollowUp_folio_idx" ON "quoteFollowUp" ("companyId", "folio", "createdAt");
CREATE INDEX IF NOT EXISTS "quoteFollowUp_createdBy_idx" ON "quoteFollowUp" ("createdBy");

CREATE OR REPLACE FUNCTION quote_follow_up_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_quote "quote"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'FOLLOW_UP_IMMUTABLE: a follow-up is added, never changed' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_quote FROM "quote"
   WHERE "id" = NEW."quoteId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'FOLLOW_UP_NO_QUOTE: the quote is not in this company' USING ERRCODE = '23503';
  END IF;
  IF v_quote."status" NOT IN ('Sent', 'Viewed', 'Accepted') THEN
    RAISE EXCEPTION 'FOLLOW_UP_NOT_SENT: a follow-up is for a quote the customer has' USING ERRCODE = '23514';
  END IF;
  -- The folio is the quote's own, never the caller's.
  NEW."folio" := v_quote."quoteId";
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "quoteFollowUp_guard" ON "quoteFollowUp";
CREATE TRIGGER "quoteFollowUp_guard"
  BEFORE INSERT OR UPDATE ON "quoteFollowUp"
  FOR EACH ROW EXECUTE FUNCTION quote_follow_up_guard();

-- One waiting discard request per quote.
CREATE UNIQUE INDEX IF NOT EXISTS "approvalRequest_quoteDiscard_pending_key"
    ON "approvalRequest" ("companyId", "documentId")
    WHERE "status" = 'Pending' AND "documentType" = 'quoteDiscard';

-- Deferred: the decision and the quote's new state land in one transaction.
CREATE OR REPLACE FUNCTION quote_discard_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF sales_order_requires(NEW."companyId", 'quoteDiscard')
     AND NOT sales_order_approved(NEW."companyId", NEW."id", 'quoteDiscard') THEN
    RAISE EXCEPTION 'QUOTE_DISCARD_NOT_APPROVED: discarding needs an approved request' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "quote_discard_guard" ON "quote";
CREATE CONSTRAINT TRIGGER "quote_discard_guard"
  AFTER UPDATE OF "status" ON "quote"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."status" = 'Cancelled' AND OLD."status" <> 'Cancelled')
  EXECUTE FUNCTION quote_discard_guard();

-- The quote leaves the follow-up in the transaction that discards it, and a
-- living order stops the discard whoever writes it (COT-E4).
CREATE OR REPLACE FUNCTION quote_discard_living_order_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."opportunityId" IS NOT NULL
     AND sales_order_requires(NEW."companyId", 'quoteDiscard')
     AND EXISTS (
       SELECT 1 FROM "salesOrder" o
       WHERE o."companyId" = NEW."companyId" AND o."opportunityId" = NEW."opportunityId"
         AND o."status" <> 'Cancelled') THEN
    RAISE EXCEPTION 'QUOTE_HAS_ORDER: a quote with a living order is not discarded' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "quote_discard_living_order_guard" ON "quote";
CREATE TRIGGER "quote_discard_living_order_guard"
  BEFORE UPDATE OF "status" ON "quote"
  FOR EACH ROW
  WHEN (NEW."status" = 'Cancelled' AND OLD."status" <> 'Cancelled')
  EXECUTE FUNCTION quote_discard_living_order_guard();

REVOKE ALL ON FUNCTION quote_follow_up_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION quote_discard_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION quote_discard_living_order_guard() FROM PUBLIC, anon, authenticated;
