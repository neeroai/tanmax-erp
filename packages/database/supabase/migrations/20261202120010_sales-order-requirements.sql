-- The four papers of a sales order, one row per mark and never rewritten: the
-- latest mark of each is its state, and no mark counts as missing. It follows
-- the order and blocks nothing.

CREATE TABLE IF NOT EXISTS "salesOrderRequirement" (
    "id" TEXT NOT NULL DEFAULT id('sorq'),
    "companyId" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL REFERENCES "salesOrder"("id") ON DELETE CASCADE,
    "requirement" TEXT NOT NULL,
    "met" BOOLEAN NOT NULL,
    "note" TEXT,
    "filePath" TEXT,
    "fileMimeType" TEXT,
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("id", "companyId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
    CONSTRAINT "salesOrderRequirement_requirement_check" CHECK ("requirement" IN (
        'planos_fichas', 'cotizacion_firmada', 'oc_sp_cliente', 'datos_faltantes')),
    CONSTRAINT "salesOrderRequirement_file_check"
        CHECK (("filePath" IS NULL) = ("fileMimeType" IS NULL)),
    CONSTRAINT "salesOrderRequirement_document_check"
        CHECK ("requirement" = 'datos_faltantes' OR NOT "met" OR "filePath" IS NOT NULL),
    CONSTRAINT "salesOrderRequirement_note_check"
        CHECK ("requirement" <> 'datos_faltantes' OR "met" OR btrim(COALESCE("note", '')) <> ''),
    CONSTRAINT "salesOrderRequirement_note_length_check"
        CHECK (char_length(COALESCE("note", '')) <= 500)
);

CREATE INDEX IF NOT EXISTS "salesOrderRequirement_companyId_idx" ON "salesOrderRequirement" ("companyId");
CREATE INDEX IF NOT EXISTS "salesOrderRequirement_salesOrderId_idx" ON "salesOrderRequirement" ("salesOrderId");
CREATE INDEX IF NOT EXISTS "salesOrderRequirement_createdBy_idx" ON "salesOrderRequirement" ("createdBy");

CREATE OR REPLACE FUNCTION sales_order_requirement_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_order "salesOrder"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'REQUIREMENT_IMMUTABLE: a mark is never rewritten, a new one is added' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO v_order FROM "salesOrder"
   WHERE "id" = NEW."salesOrderId" AND "companyId" = NEW."companyId";
  IF NOT FOUND THEN
    RAISE EXCEPTION 'REQUIREMENT_NO_ORDER: the order is not in this company' USING ERRCODE = '23503';
  END IF;
  IF v_order."customFields"->>'tipo' = 'produccion' THEN
    RAISE EXCEPTION 'REQUIREMENT_NOT_APPLICABLE: a production order carries no requirements' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrderRequirement_guard" ON "salesOrderRequirement";
CREATE TRIGGER "salesOrderRequirement_guard"
  BEFORE INSERT OR UPDATE ON "salesOrderRequirement"
  FOR EACH ROW EXECUTE FUNCTION sales_order_requirement_guard();

REVOKE ALL ON FUNCTION sales_order_requirement_guard() FROM PUBLIC, anon, authenticated;
