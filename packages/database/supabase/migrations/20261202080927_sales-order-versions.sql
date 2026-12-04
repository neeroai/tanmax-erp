-- Editing a sales order until production is authorized: one edit is one version
-- with its before and after; after the authorization its lines are frozen for
-- every writer. The freeze binds a company that enables the production rule.

CREATE TABLE IF NOT EXISTS "salesOrderVersion" (
    "id" TEXT NOT NULL DEFAULT id('sov'),
    "companyId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL REFERENCES "salesOrder"("id") ON DELETE CASCADE,
    "version" INTEGER NOT NULL,
    "operation" TEXT NOT NULL,
    "salesOrderLineId" TEXT,
    "before" JSONB,
    "after" JSONB,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "salesOrderVersion_version_check" CHECK ("version" >= 1),
    CONSTRAINT "salesOrderVersion_operation_check" CHECK ("operation" IN
        ('setQuantity', 'setDiscount', 'setItem', 'add', 'remove', 'setDeliveryDate'))
);

CREATE INDEX IF NOT EXISTS "salesOrderVersion_companyId_idx" ON "salesOrderVersion" ("companyId");
CREATE INDEX IF NOT EXISTS "salesOrderVersion_salesOrderId_idx" ON "salesOrderVersion" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "salesOrderVersion_createdBy_idx" ON "salesOrderVersion" ("createdBy");
ALTER TABLE "salesOrderVersion" DROP CONSTRAINT IF EXISTS "salesOrderVersion_salesOrderId_version_key";
ALTER TABLE "salesOrderVersion" ADD CONSTRAINT "salesOrderVersion_salesOrderId_version_key"
    UNIQUE ("salesOrderId", "version");

CREATE OR REPLACE FUNCTION sales_order_line_freeze_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_row "salesOrderLine"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN v_row := OLD; ELSE v_row := NEW; END IF;
  IF TG_OP = 'UPDATE' AND
     (NEW."salesOrderId", NEW."itemId", NEW."saleQuantity", NEW."unitPrice", NEW."unitOfMeasureCode", NEW."description")
     IS NOT DISTINCT FROM
     (OLD."salesOrderId", OLD."itemId", OLD."saleQuantity", OLD."unitPrice", OLD."unitOfMeasureCode", OLD."description") THEN
    RETURN NEW;
  END IF;
  -- A line that goes with its order or its company is not an edit. The order is
  -- locked so an edit and the production authorization cannot cross.
  PERFORM 1 FROM "salesOrder" o JOIN "company" c ON c."id" = o."companyId"
    WHERE o."id" = v_row."salesOrderId" FOR UPDATE OF o;
  IF FOUND
     AND sales_order_requires(v_row."companyId", 'salesOrderProduction')
     AND sales_order_approved(v_row."companyId", v_row."salesOrderId", 'salesOrderProduction') THEN
    RAISE EXCEPTION 'ORDER_FROZEN: production is authorized, the order is no longer edited' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrderLine_freeze_guard" ON "salesOrderLine";
CREATE TRIGGER "salesOrderLine_freeze_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "salesOrderLine"
  FOR EACH ROW EXECUTE FUNCTION sales_order_line_freeze_guard();

REVOKE ALL ON FUNCTION sales_order_line_freeze_guard() FROM PUBLIC, anon, authenticated;
