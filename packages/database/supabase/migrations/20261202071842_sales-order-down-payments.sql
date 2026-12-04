-- Sales order down payments, ordered authorizations, cancellation by approval
-- and a state log. Every rule is enforced here so no writer can skip it. The
-- approval rules bind a company only once it enables the approval rule of that
-- step (Settings > Approval Rules); other companies keep today's behaviour.

DO $$ BEGIN
  CREATE TYPE "downPaymentStatus" AS ENUM ('Pending', 'Validated', 'Rejected');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- A record of money received: no balance and no ledger entry.
CREATE TABLE IF NOT EXISTS "salesOrderDownPayment" (
    "id" TEXT NOT NULL DEFAULT id('sodp'),
    "companyId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL REFERENCES "salesOrder"("id") ON DELETE NO ACTION,
    "amount" NUMERIC NOT NULL,
    "paymentDate" DATE NOT NULL,
    "receiptPath" TEXT NOT NULL,
    "receiptMimeType" TEXT NOT NULL,
    "status" "downPaymentStatus" NOT NULL DEFAULT 'Pending',
    "decisionBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "decisionAt" TIMESTAMP WITH TIME ZONE,
    "decisionNotes" TEXT,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "salesOrderDownPayment_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "salesOrderDownPayment_receipt_check"
        CHECK (btrim("receiptPath") <> '' AND btrim("receiptMimeType") <> ''),
    CONSTRAINT "salesOrderDownPayment_decision_check"
        CHECK (("status" = 'Pending') = ("decisionBy" IS NULL AND "decisionAt" IS NULL)),
    CONSTRAINT "salesOrderDownPayment_rejection_check"
        CHECK ("status" <> 'Rejected' OR btrim(COALESCE("decisionNotes", '')) <> '')
);

CREATE INDEX IF NOT EXISTS "salesOrderDownPayment_companyId_idx" ON "salesOrderDownPayment" ("companyId");
CREATE INDEX IF NOT EXISTS "salesOrderDownPayment_salesOrderId_idx" ON "salesOrderDownPayment" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "salesOrderDownPayment_createdBy_idx" ON "salesOrderDownPayment" ("createdBy");
CREATE INDEX IF NOT EXISTS "salesOrderDownPayment_decisionBy_idx" ON "salesOrderDownPayment" ("decisionBy");

-- The state log Carbon already has, which nothing writes: it gains where the
-- order came from and why.
ALTER TABLE "salesOrderStatusHistory" ADD COLUMN IF NOT EXISTS "fromStatus" "salesOrderStatus";
ALTER TABLE "salesOrderStatusHistory" ADD COLUMN IF NOT EXISTS "notes" TEXT;

ALTER TABLE "approvalRequest" ADD COLUMN IF NOT EXISTS "requestNotes" TEXT;

-- One waiting request per step of an order; one approval of each step.
CREATE UNIQUE INDEX IF NOT EXISTS "approvalRequest_salesOrder_pending_key"
    ON "approvalRequest" ("companyId", "documentType", "documentId")
    WHERE "status" = 'Pending' AND "documentType" IN (
        'salesOrderSupply', 'salesOrderProduction', 'salesOrderDelivery', 'salesOrderCancellation');
CREATE UNIQUE INDEX IF NOT EXISTS "approvalRequest_salesOrder_approved_key"
    ON "approvalRequest" ("companyId", "documentType", "documentId")
    WHERE "status" = 'Approved' AND "documentType" IN (
        'salesOrderSupply', 'salesOrderProduction', 'salesOrderDelivery', 'salesOrderCancellation');

CREATE OR REPLACE FUNCTION sales_order_requires(p_company_id TEXT, p_type "approvalDocumentType")
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "approvalRule" r
    WHERE r."companyId" = p_company_id AND r."documentType" = p_type AND r."enabled"
  );
$$;

CREATE OR REPLACE FUNCTION sales_order_approved(p_company_id TEXT, p_order_id TEXT, p_type "approvalDocumentType")
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "approvalRequest" a
    WHERE a."companyId" = p_company_id AND a."documentId" = p_order_id
      AND a."documentType" = p_type AND a."status" = 'Approved'
  );
$$;

CREATE OR REPLACE FUNCTION sales_order_has_down_payment(p_company_id TEXT, p_order_id TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM "salesOrderDownPayment" d
    WHERE d."companyId" = p_company_id AND d."salesOrderId" = p_order_id
      AND d."status" = 'Validated'
  );
$$;

REVOKE ALL ON FUNCTION sales_order_requires(TEXT, "approvalDocumentType") FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_approved(TEXT, TEXT, "approvalDocumentType") FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_has_down_payment(TEXT, TEXT) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION sales_order_down_payment_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order "salesOrder"%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM "salesOrder"
   WHERE "id" = NEW."salesOrderId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DOWN_PAYMENT_NO_ORDER: the order is not in this company' USING ERRCODE = '23503';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'Pending' THEN
      RAISE EXCEPTION 'DOWN_PAYMENT_STARTS_PENDING: a down payment is registered before it is decided' USING ERRCODE = '23514';
    END IF;
  ELSE
    IF (NEW."salesOrderId", NEW."companyId", NEW."amount", NEW."paymentDate", NEW."receiptPath",
        NEW."receiptMimeType", NEW."createdBy", NEW."createdAt")
       IS DISTINCT FROM
       (OLD."salesOrderId", OLD."companyId", OLD."amount", OLD."paymentDate", OLD."receiptPath",
        OLD."receiptMimeType", OLD."createdBy", OLD."createdAt") THEN
      RAISE EXCEPTION 'DOWN_PAYMENT_IMMUTABLE: only its decision is written' USING ERRCODE = '23514';
    END IF;
    IF OLD."status" <> 'Pending' THEN
      RAISE EXCEPTION 'DOWN_PAYMENT_DECIDED: this down payment was already decided' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF v_order."status" = 'Cancelled' OR v_order."customFields"->>'tipo' = 'produccion' THEN
    RAISE EXCEPTION 'DOWN_PAYMENT_NOT_APPLICABLE: a production or cancelled order takes no down payment' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrderDownPayment_guard" ON "salesOrderDownPayment";
CREATE TRIGGER "salesOrderDownPayment_guard"
  BEFORE INSERT OR UPDATE ON "salesOrderDownPayment"
  FOR EACH ROW EXECUTE FUNCTION sales_order_down_payment_guard();

CREATE OR REPLACE FUNCTION sales_order_approval_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order "salesOrder"%ROWTYPE;
  v_type TEXT := NEW."documentType"::TEXT;
BEGIN
  IF v_type NOT IN ('salesOrderSupply', 'salesOrderProduction', 'salesOrderDelivery', 'salesOrderCancellation') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" <> 'Pending' THEN
    RAISE EXCEPTION 'APPROVAL_DECIDED: this request was already decided' USING ERRCODE = '23514';
  END IF;
  IF v_type = 'salesOrderCancellation' AND btrim(COALESCE(NEW."requestNotes", '')) = '' THEN
    RAISE EXCEPTION 'CANCELLATION_NEEDS_REASON: a cancellation is requested with a reason' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_order FROM "salesOrder"
   WHERE "id" = NEW."documentId" AND "companyId" = NEW."companyId" FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'APPROVAL_NO_ORDER: the order is not in this company' USING ERRCODE = '23503';
  END IF;
  -- A rejection or a withdrawal has nothing to meet.
  IF NEW."status" NOT IN ('Pending', 'Approved') THEN
    RETURN NEW;
  END IF;
  -- Approving a cancellation moves the order in the same transaction, so the
  -- order may already be Cancelled here.
  IF v_order."status" = 'Invoiced'
     OR (v_order."status" = 'Cancelled' AND NOT (v_type = 'salesOrderCancellation' AND NEW."status" = 'Approved')) THEN
    RAISE EXCEPTION 'APPROVAL_NOT_APPLICABLE: the order is closed' USING ERRCODE = '23514';
  END IF;
  IF v_type = 'salesOrderCancellation' THEN
    RETURN NEW;
  END IF;
  IF v_order."customFields"->>'tipo' = 'produccion' THEN
    RAISE EXCEPTION 'APPROVAL_NOT_APPLICABLE: a production order is not authorized' USING ERRCODE = '23514';
  END IF;
  IF NEW."status" <> 'Approved' THEN
    RETURN NEW;
  END IF;
  IF v_type = 'salesOrderSupply' AND NOT sales_order_has_down_payment(NEW."companyId", v_order."id") THEN
    RAISE EXCEPTION 'APPROVAL_NEEDS_DOWN_PAYMENT: supply needs a validated down payment' USING ERRCODE = '23514';
  END IF;
  IF (v_type = 'salesOrderProduction' AND NOT sales_order_approved(NEW."companyId", v_order."id", 'salesOrderSupply'))
     OR (v_type = 'salesOrderDelivery' AND NOT sales_order_approved(NEW."companyId", v_order."id", 'salesOrderProduction')) THEN
    RAISE EXCEPTION 'APPROVAL_OUT_OF_ORDER: production needs supply, and delivery needs production' USING ERRCODE = '23514';
  END IF;
  IF v_type = 'salesOrderProduction' AND v_order."status" <> 'Measured' THEN
    RAISE EXCEPTION 'APPROVAL_NOT_MEASURED: production is authorized on a measured order' USING ERRCODE = '23514';
  END IF;
  IF v_type = 'salesOrderDelivery' AND btrim(COALESCE(NEW."decisionNotes", '')) = '' THEN
    RAISE EXCEPTION 'APPROVAL_NEEDS_NOTE: delivery needs a note that confirms the credit' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "approvalRequest_salesOrder_guard" ON "approvalRequest";
CREATE TRIGGER "approvalRequest_salesOrder_guard"
  BEFORE INSERT OR UPDATE ON "approvalRequest"
  FOR EACH ROW EXECUTE FUNCTION sales_order_approval_guard();

CREATE OR REPLACE FUNCTION sales_order_production_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."status" <> 'In Production' OR OLD."status" = 'In Production'
     OR NEW."customFields"->>'tipo' = 'produccion' THEN
    RETURN NEW;
  END IF;
  IF sales_order_requires(NEW."companyId", 'salesOrderSupply')
     AND NOT sales_order_has_down_payment(NEW."companyId", NEW."id") THEN
    RAISE EXCEPTION 'ORDER_WITHOUT_DOWN_PAYMENT: production needs a validated down payment' USING ERRCODE = '23514';
  END IF;
  IF sales_order_requires(NEW."companyId", 'salesOrderProduction')
     AND NOT sales_order_approved(NEW."companyId", NEW."id", 'salesOrderProduction') THEN
    RAISE EXCEPTION 'ORDER_WITHOUT_PRODUCTION_APPROVAL: production needs its authorization' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrder_production_guard" ON "salesOrder";
CREATE TRIGGER "salesOrder_production_guard"
  BEFORE UPDATE OF "status" ON "salesOrder"
  FOR EACH ROW EXECUTE FUNCTION sales_order_production_guard();

-- Deferred: approving a cancellation moves the order and records the decision
-- in one transaction, in either order.
CREATE OR REPLACE FUNCTION sales_order_cancellation_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF sales_order_requires(NEW."companyId", 'salesOrderCancellation')
     AND NOT sales_order_approved(NEW."companyId", NEW."id", 'salesOrderCancellation') THEN
    RAISE EXCEPTION 'ORDER_CANCELLATION_NOT_APPROVED: cancelling needs an approved request' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrder_cancellation_guard" ON "salesOrder";
CREATE CONSTRAINT TRIGGER "salesOrder_cancellation_guard"
  AFTER UPDATE OF "status" ON "salesOrder"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (NEW."status" = 'Cancelled' AND OLD."status" <> 'Cancelled')
  EXECUTE FUNCTION sales_order_cancellation_guard();

CREATE OR REPLACE FUNCTION sales_order_log_transition()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  INSERT INTO "salesOrderStatusHistory" ("companyId", "salesOrderId", "fromStatus", "status", "createdBy")
  VALUES (NEW."companyId", NEW."id", OLD."status", NEW."status", COALESCE(NEW."updatedBy", NEW."createdBy"));
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrder_log_transition" ON "salesOrder";
CREATE TRIGGER "salesOrder_log_transition"
  AFTER UPDATE OF "status" ON "salesOrder"
  FOR EACH ROW
  WHEN (NEW."status" IS DISTINCT FROM OLD."status")
  EXECUTE FUNCTION sales_order_log_transition();

REVOKE ALL ON FUNCTION sales_order_down_payment_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_approval_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_production_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_cancellation_guard() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION sales_order_log_transition() FROM PUBLIC, anon, authenticated;
