-- What comes from SAE, read only (decisions d07, d08 and d10, Javier
-- 2026-12-04; card #753). While SAE is the fiscal system its invoices, stamps,
-- charges and payments are shown from here, never inserted into Carbon's
-- salesInvoice or payment tables: there they could be posted with the wrong
-- date. Rows arrive from the SAE copy as they are (one row per SAE table and
-- key) into saeInbound; the views below read them in each document's own
-- currency. Only the server writes (serviceOnly in the authz manifest).

-- What each SAE concept means differs per company. Defaults: Tanmax's CONC01,
-- measured 2026-11-20 (admin migration 780): 2 and 27 charge a pedido, 1 and
-- 18 charge an invoice, 28 «pedido facturado» moves a pedido's charge to its
-- invoice (not money received), 17 applies an advance (money received).
-- A credit is a payment when its concept says so (CONC01.ES_FMA_PAG = 'S').
ALTER TABLE "saeSource"
  ADD COLUMN IF NOT EXISTS "orderChargeConcepts" INTEGER[] NOT NULL DEFAULT '{2,27}',
  ADD COLUMN IF NOT EXISTS "invoiceChargeConcepts" INTEGER[] NOT NULL DEFAULT '{1,18}',
  ADD COLUMN IF NOT EXISTS "invoicedOrderConcepts" INTEGER[] NOT NULL DEFAULT '{28}',
  ADD COLUMN IF NOT EXISTS "advanceConcepts" INTEGER[] NOT NULL DEFAULT '{17}';

CREATE TABLE IF NOT EXISTS "saeInbound" (
  "id" TEXT NOT NULL DEFAULT id('sai'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "sourceId" TEXT NOT NULL,
  "saeTable" TEXT NOT NULL CHECK ("saeTable" ~ '^[A-Z_]+[0-9]{2}$'),
  "saeRowKey" TEXT NOT NULL CHECK ("saeRowKey" <> ''),
  -- SAE's own change mark (VERSION_SINC); NULL when the table has none.
  "saeVersion" TIMESTAMP WITH TIME ZONE,
  "data" JSONB NOT NULL,
  "deletedAt" TIMESTAMP WITH TIME ZONE,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("sourceId", "companyId") REFERENCES "saeSource"("id", "companyId") ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS "saeInbound_row_key" ON "saeInbound" ("sourceId", "saeTable", "saeRowKey");
CREATE INDEX IF NOT EXISTS "saeInbound_company_table_idx" ON "saeInbound" ("companyId", "saeTable");
CREATE INDEX IF NOT EXISTS "saeInbound_sourceId_idx" ON "saeInbound" ("sourceId", "companyId");
CREATE INDEX IF NOT EXISTS "saeInbound_stamp_doc_idx" ON "saeInbound" ("sourceId", ("data"->>'CVE_DOC')) WHERE "saeTable" = 'CFDI01';
CREATE INDEX IF NOT EXISTS "saeInbound_createdBy_idx" ON "saeInbound" ("createdBy");
CREATE INDEX IF NOT EXISTS "saeInbound_updatedBy_idx" ON "saeInbound" ("updatedBy");
ALTER TABLE "saeInbound" ENABLE ROW LEVEL SECURITY;

-- Lands SAE rows. A row that carries a version never takes an older one, nor
-- one without a version (it was written before SAE marked changes); rows of a
-- table without versions always take the latest delivery. Returns how many
-- rows changed. Batch: [{table, key, version, data, deleted}].
CREATE OR REPLACE FUNCTION public.sae_inbound_apply(p_company_id TEXT, p_source_id TEXT, p_batch JSONB)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e RECORD;
  v_rows INTEGER;
  v_landed INTEGER := 0;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_inbound_apply is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(p_batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'An SAE batch is a JSON array' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  FOR e IN
    SELECT * FROM jsonb_to_recordset(p_batch)
      AS x("table" TEXT, "key" TEXT, "version" TIMESTAMPTZ, "data" JSONB, "deleted" BOOLEAN)
  LOOP
    IF e."table" IS NULL OR e."key" IS NULL OR e."data" IS NULL THEN
      RAISE EXCEPTION 'Malformed SAE row: %', row_to_json(e) USING ERRCODE = 'invalid_parameter_value';
    END IF;
    INSERT INTO "saeInbound" ("companyId", "sourceId", "saeTable", "saeRowKey", "saeVersion", "data", "deletedAt")
      VALUES (p_company_id, p_source_id, e."table", e."key", e."version", e."data",
              CASE WHEN coalesce(e."deleted", false) THEN now() END)
      ON CONFLICT ("sourceId", "saeTable", "saeRowKey") DO UPDATE
        SET "saeVersion" = excluded."saeVersion", "data" = excluded."data",
            "deletedAt" = excluded."deletedAt", "updatedAt" = now()
        WHERE "saeInbound"."saeVersion" IS NULL
           OR (excluded."saeVersion" IS NOT NULL AND excluded."saeVersion" >= "saeInbound"."saeVersion");
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    v_landed := v_landed + v_rows;
  END LOOP;
  RETURN v_landed;
END;
$$;

-- An SAE date ('2026-02-02' or '2026-02-02T00:00:00') as a date.
CREATE OR REPLACE FUNCTION public.sae_date(p_value TEXT)
RETURNS DATE
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE WHEN p_value ~ '^\d{4}-\d{2}-\d{2}' THEN left(p_value, 10)::date END;
$$;

-- Every charge (CUEN_M01) and credit (CUEN_DET01) of an SAE account, in the
-- document's own currency. countsAsCollection is money received: a «pedido
-- facturado» credit only moves a charge from the pedido to its invoice.
-- A balance is sum(sign * amount) per account and currency.
CREATE OR REPLACE VIEW "saeReceivable" WITH (security_invoker = true) AS
SELECT
  r."companyId", r."sourceId", r."saeTable", r."saeRowKey",
  CASE r."saeTable" WHEN 'CUEN_M01' THEN 'charge' ELSE 'credit' END AS "entry",
  r."data"->>'CVE_CLIE' AS "customerKey",
  r."data"->>'REFER' AS "reference",
  (r."data"->>'NUM_CPTO')::INTEGER AS "concept",
  nullif(r."data"->>'ID_MOV', '')::INTEGER AS "appliesToConcept",
  r."data"->>'DOCTO' AS "document",
  sae_currency_code(r."data"->>'NUM_MONED') AS "currencyCode",
  (r."data"->>'TCAMBIO')::NUMERIC AS "exchangeRate",
  (r."data"->>'SIGNO')::INTEGER AS "sign",
  CASE WHEN sae_currency_code(r."data"->>'NUM_MONED') = 'MXN' THEN (r."data"->>'IMPORTE')::NUMERIC
       ELSE (r."data"->>'IMPMON_EXT')::NUMERIC END AS "amount",
  (r."data"->>'IMPORTE')::NUMERIC AS "amountMxn",
  sae_date(r."data"->>'FECHA_APLI') AS "appliedOn",
  sae_date(r."data"->>'FECHA_VENC') AS "dueOn",
  k."kind",
  k."kind" IN ('payment', 'appliedAdvance') AS "countsAsCollection"
FROM "saeInbound" r
JOIN "saeSource" s ON s."id" = r."sourceId" AND s."companyId" = r."companyId"
LEFT JOIN LATERAL (
  SELECT c."data"->>'ES_FMA_PAG' AS "isPaymentForm" FROM "saeInbound" c
  WHERE c."sourceId" = r."sourceId" AND c."saeTable" = 'CONC01'
    AND c."data"->>'NUM_CPTO' = r."data"->>'NUM_CPTO' AND c."deletedAt" IS NULL
  LIMIT 1
) c ON true
CROSS JOIN LATERAL (SELECT CASE
  WHEN r."saeTable" = 'CUEN_M01' AND (r."data"->>'NUM_CPTO')::INTEGER = ANY (s."orderChargeConcepts") THEN 'orderCharge'
  WHEN r."saeTable" = 'CUEN_M01' AND (r."data"->>'NUM_CPTO')::INTEGER = ANY (s."invoiceChargeConcepts") THEN 'invoiceCharge'
  WHEN r."saeTable" = 'CUEN_M01' THEN 'otherCharge'
  WHEN (r."data"->>'NUM_CPTO')::INTEGER = ANY (s."invoicedOrderConcepts") THEN 'invoicedOrder'
  WHEN (r."data"->>'NUM_CPTO')::INTEGER = ANY (s."advanceConcepts") THEN 'appliedAdvance'
  WHEN c."isPaymentForm" = 'S' THEN 'payment'
  ELSE 'otherCredit' END AS "kind") k
WHERE r."saeTable" IN ('CUEN_M01', 'CUEN_DET01') AND r."deletedAt" IS NULL;

-- Each SAE invoice (FACTF01) in its own currency, with its stamp (CFDI01).
-- Cancelled when SAE says so or the stamp was cancelled.
CREATE OR REPLACE VIEW "saeFiscalDocument" WITH (security_invoker = true) AS
SELECT
  f."companyId", f."sourceId",
  f."data"->>'CVE_DOC' AS "saeKey",
  f."data"->>'CVE_CLPV' AS "customerKey",
  nullif(btrim(f."data"->>'CVE_PEDI'), '') AS "orderKey",
  sae_read_back(f."data", 0)->>'currency' AS "currencyCode",
  (sae_read_back(f."data", 0)->>'amount')::NUMERIC AS "amount",
  round((f."data"->>'IMPORTE')::NUMERIC * coalesce((f."data"->>'TIPCAMB')::NUMERIC, 1), 2) AS "amountMxn",
  (f."data"->>'TIPCAMB')::NUMERIC AS "exchangeRate",
  sae_date(f."data"->>'FECHA_DOC') AS "documentDate",
  sae_date(f."data"->>'FECHA_VEN') AS "dueDate",
  f."data"->>'RFC' AS "rfc",
  f."data"->>'USO_CFDI' AS "cfdiUse",
  f."data"->>'METODODEPAGO' AS "paymentMethod",
  st."uuid", st."stampedAt", st."cancelledAt",
  (f."data"->>'STATUS' = 'C' OR st."cancelledAt" IS NOT NULL) AS "cancelled"
FROM "saeInbound" f
LEFT JOIN LATERAL (
  SELECT c."data"->>'UUID' AS "uuid",
         nullif(c."data"->>'FECHA_CERT', '')::TIMESTAMP AS "stampedAt",
         nullif(c."data"->>'FECHA_CANCELA', '')::TIMESTAMP AS "cancelledAt"
  FROM "saeInbound" c
  WHERE c."sourceId" = f."sourceId" AND c."saeTable" = 'CFDI01'
    AND c."data"->>'CVE_DOC' = f."data"->>'CVE_DOC' AND c."deletedAt" IS NULL
  ORDER BY c."data"->>'FECHA_CANCELA' DESC NULLS LAST, c."data"->>'FECHA_CERT' DESC
  LIMIT 1
) st ON true
WHERE f."saeTable" = 'FACTF01' AND f."deletedAt" IS NULL;

-- The taxes of each SAE invoice: its four tax slots (IMP_TOT1..4), the
-- non-zero ones, in the invoice's own currency like its IMPORTE. Which tax
-- each slot is depends on the company's SAE setup.
CREATE OR REPLACE VIEW "saeFiscalTax" WITH (security_invoker = true) AS
SELECT
  f."companyId", f."sourceId", f."data"->>'CVE_DOC' AS "saeKey", t."slot",
  round(t."amount", 2) AS "amount",
  round(t."amount" * coalesce((f."data"->>'TIPCAMB')::NUMERIC, 1), 2) AS "amountMxn"
FROM "saeInbound" f
CROSS JOIN LATERAL (VALUES
  (1, (f."data"->>'IMP_TOT1')::NUMERIC), (2, (f."data"->>'IMP_TOT2')::NUMERIC),
  (3, (f."data"->>'IMP_TOT3')::NUMERIC), (4, (f."data"->>'IMP_TOT4')::NUMERIC)
) AS t("slot", "amount")
WHERE f."saeTable" = 'FACTF01' AND f."deletedAt" IS NULL AND coalesce(t."amount", 0) <> 0;

-- Which pedido became which invoice: the «pedido facturado» credits (many to
-- many) and the invoice's own pedido (FACTF01.CVE_PEDI). Keys exactly as SAE
-- wrote them.
CREATE OR REPLACE VIEW "saeDocumentLink" WITH (security_invoker = true) AS
SELECT "companyId", "sourceId", "orderKey", "invoiceKey", array_agg(DISTINCT "via") AS "via"
FROM (
  SELECT r."companyId", r."sourceId", r."reference" AS "orderKey", r."document" AS "invoiceKey", 'invoicedOrder' AS "via"
  FROM "saeReceivable" r WHERE r."kind" = 'invoicedOrder' AND r."document" IS NOT NULL
  UNION ALL
  SELECT f."companyId", f."sourceId", f."orderKey", f."saeKey", 'invoiceHeader'
  FROM "saeFiscalDocument" f WHERE f."orderKey" IS NOT NULL
) l
GROUP BY "companyId", "sourceId", "orderKey", "invoiceKey";

-- A difference on an SAE account's balance (#753) besides those on a request
-- to SAE (#751) and an SAE cancellation (#755).
ALTER TABLE "saeReconciliation" DROP CONSTRAINT IF EXISTS "saeReconciliation_recordType_check";
ALTER TABLE "saeReconciliation" ADD CONSTRAINT "saeReconciliation_recordType_check"
  CHECK ("recordType" IN ('customer', 'quote', 'salesOrder', 'invoice', 'payment', 'item', 'saeAccount'));
CREATE UNIQUE INDEX IF NOT EXISTS "saeReconciliation_open_account_key"
  ON "saeReconciliation" ("companyId", "sourceId", "recordId", ("differences"->>'currency'))
  WHERE "status" = 'Open' AND "recordType" = 'saeAccount';

-- Compares a cut of the SAE copy (each account's balance per currency, as the
-- copy computes it) with what landed here. An account that differs by a cent
-- or more opens one difference; one that matches resolves its open one. Only
-- the accounts in the cut are compared. Returns how many differ.
-- SAE pads its account keys with leading spaces (CVE_CLIE '     C1') and the
-- copy's balance view trims them, so accounts are matched trimmed.
CREATE OR REPLACE FUNCTION public.sae_receivable_reconcile(
  p_company_id TEXT, p_source_id TEXT, p_cut TEXT, p_balances JSONB
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  e RECORD;
  v_differ INTEGER := 0;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_receivable_reconcile is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  FOR e IN
    WITH cut AS (
      SELECT * FROM jsonb_to_recordset(p_balances) AS x("account" TEXT, "currency" TEXT, "balance" NUMERIC)
    ), held AS (
      SELECT btrim(r."customerKey") AS "account", r."currencyCode", sum(r."sign" * r."amount") AS "balance"
      FROM "saeReceivable" r
      WHERE r."companyId" = p_company_id AND r."sourceId" = p_source_id
        AND (btrim(r."customerKey"), r."currencyCode") IN (SELECT btrim("account"), "currency" FROM cut)
      GROUP BY 1, 2
    )
    SELECT cut."account", cut."currency", cut."balance" AS "expected", coalesce(held."balance", 0) AS "actual"
    FROM cut LEFT JOIN held ON held."account" = btrim(cut."account") AND held."currencyCode" = cut."currency"
  LOOP
    IF abs(e."expected" - e."actual") < 0.01 THEN
      UPDATE "saeReconciliation"
        SET "status" = 'Resolved', "resolution" = format('Matched on cut %s', p_cut), "updatedAt" = now()
        WHERE "companyId" = p_company_id AND "sourceId" = p_source_id AND "recordType" = 'saeAccount'
          AND "recordId" = e."account" AND "differences"->>'currency' = e."currency" AND "status" = 'Open';
    ELSE
      v_differ := v_differ + 1;
      INSERT INTO "saeReconciliation" ("companyId", "sourceId", "recordType", "recordId", "differences")
        VALUES (p_company_id, p_source_id, 'saeAccount', e."account", jsonb_build_object(
          'currency', e."currency", 'cut', p_cut,
          'balance', jsonb_build_object('expected', trim_scale(e."expected"), 'actual', trim_scale(e."actual"))))
        ON CONFLICT ("companyId", "sourceId", "recordId", ("differences"->>'currency'))
          WHERE "status" = 'Open' AND "recordType" = 'saeAccount'
          DO UPDATE SET "differences" = excluded."differences", "updatedAt" = now();
    END IF;
  END LOOP;
  RETURN v_differ;
END;
$$;

REVOKE ALL ON FUNCTION public.sae_inbound_apply(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sae_receivable_reconcile(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sae_inbound_apply(TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.sae_receivable_reconcile(TEXT, TEXT, TEXT, JSONB) TO service_role;
