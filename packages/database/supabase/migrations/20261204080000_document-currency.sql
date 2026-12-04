-- Currency and exchange rate per document (decision d09, Javier 2026-12-04;
-- register PLA-F9). Quotes, pedidos and invoices already store their currency
-- and rate; this adds it to down payments, refuses a stale rate where a
-- document is approved, and reads SAE's documents back in their own currency.
-- The old outbound procedure stored 100 USD as 100 pesos.

-- How old a rate may be when a document is approved. Open (PLA-F9): which rate
-- Tanmax uses with its customers is Luis's to confirm; 3 days covers a weekend
-- between two published rates.
ALTER TABLE "companySettings"
  ADD COLUMN IF NOT EXISTS "exchangeRateMaxAgeDays" INTEGER NOT NULL DEFAULT 3
    CHECK ("exchangeRateMaxAgeDays" > 0);

-- A rate is current when the company pinned it within the window, or when the
-- market rates it is computed from (the currency's and the base's, both quoted
-- against USD) were published within it. The publication date counts, not the
-- load date: the factory seed (18.5 MXN, 2026-09-01) was loaded with the
-- install and is still stale.
CREATE OR REPLACE FUNCTION public.exchange_rate_is_current(p_company_id TEXT, p_currency_code TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_base TEXT;
  v_days INTEGER;
  v_pinned TIMESTAMPTZ;
  v_code DATE;
  v_base_date DATE;
BEGIN
  SELECT c."baseCurrencyCode", coalesce(s."exchangeRateMaxAgeDays", 3) INTO v_base, v_days
  FROM "company" c LEFT JOIN "companySettings" s ON s."id" = c."id"
  WHERE c."id" = p_company_id;
  IF v_base IS NULL THEN RETURN false; END IF;
  IF p_currency_code = v_base THEN RETURN true; END IF;

  SELECT coalesce(o."updatedAt", o."createdAt") INTO v_pinned FROM "exchangeRateOverride" o
    WHERE o."companyId" = p_company_id AND o."currencyCode" = p_currency_code;
  IF v_pinned IS NOT NULL THEN
    RETURN v_pinned >= now() - make_interval(days => v_days);
  END IF;

  SELECT max(x."effectiveDate") INTO v_code FROM "exchangeRate" x
    WHERE x."currencyCode" = p_currency_code AND x."effectiveDate" <= CURRENT_DATE;
  SELECT max(x."effectiveDate") INTO v_base_date FROM "exchangeRate" x
    WHERE x."currencyCode" = v_base AND x."effectiveDate" <= CURRENT_DATE;
  RETURN v_code >= CURRENT_DATE - v_days
     AND (v_base = 'USD' OR v_base_date >= CURRENT_DATE - v_days);
END;
$$;

CREATE OR REPLACE FUNCTION public.document_exchange_rate_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_base TEXT;
  v_days INTEGER;
BEGIN
  SELECT c."baseCurrencyCode", coalesce(s."exchangeRateMaxAgeDays", 3) INTO v_base, v_days
  FROM "company" c LEFT JOIN "companySettings" s ON s."id" = c."id"
  WHERE c."id" = NEW."companyId";
  IF NEW."currencyCode" IS NULL OR NEW."currencyCode" = v_base THEN
    RETURN NEW;
  END IF;
  IF NOT exchange_rate_is_current(NEW."companyId", NEW."currencyCode")
     OR NEW."exchangeRateUpdatedAt" IS NULL
     OR NEW."exchangeRateUpdatedAt" < now() - make_interval(days => v_days) THEN
    RAISE EXCEPTION 'EXCHANGE_RATE_STALE: the % rate of this document is older than % days', NEW."currencyCode", v_days
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "quote_exchange_rate_guard" ON "quote";
CREATE TRIGGER "quote_exchange_rate_guard"
  BEFORE UPDATE OF "status" ON "quote"
  FOR EACH ROW WHEN (NEW."status" = 'Approved' AND OLD."status" IS DISTINCT FROM 'Approved')
  EXECUTE FUNCTION public.document_exchange_rate_guard();

DROP TRIGGER IF EXISTS "salesOrder_exchange_rate_guard" ON "salesOrder";
CREATE TRIGGER "salesOrder_exchange_rate_guard"
  BEFORE UPDATE OF "status" ON "salesOrder"
  FOR EACH ROW WHEN (NEW."status" = 'Confirmed' AND OLD."status" IS DISTINCT FROM 'Confirmed')
  EXECUTE FUNCTION public.document_exchange_rate_guard();

-- A down payment keeps its own currency and rate (payment currency per unit
-- of the company's base currency, on the payment date), so a payment in pesos
-- on a pedido in dollars keeps both. Without one it takes the pedido's.
ALTER TABLE "salesOrderDownPayment"
  ADD COLUMN IF NOT EXISTS "currencyCode" TEXT REFERENCES "currencyCode"("code") ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS "exchangeRate" NUMERIC CHECK ("exchangeRate" > 0);

UPDATE "salesOrderDownPayment" d
  SET "currencyCode" = coalesce(o."currencyCode", c."baseCurrencyCode"),
      "exchangeRate" = coalesce(o."exchangeRate", 1)
  FROM "salesOrder" o JOIN "company" c ON c."id" = o."companyId"
  WHERE o."id" = d."salesOrderId" AND o."companyId" = d."companyId" AND d."currencyCode" IS NULL;

CREATE OR REPLACE FUNCTION public.sales_order_down_payment_currency()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW."currencyCode" IS NULL THEN
    SELECT coalesce(o."currencyCode", c."baseCurrencyCode") INTO NEW."currencyCode"
    FROM "salesOrder" o JOIN "company" c ON c."id" = o."companyId"
    WHERE o."id" = NEW."salesOrderId" AND o."companyId" = NEW."companyId";
  END IF;
  IF NEW."exchangeRate" IS NULL THEN
    NEW."exchangeRate" := get_exchange_rate(NEW."companyId", NEW."currencyCode", NEW."paymentDate");
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "salesOrderDownPayment_currency" ON "salesOrderDownPayment";
CREATE TRIGGER "salesOrderDownPayment_currency"
  BEFORE INSERT ON "salesOrderDownPayment"
  FOR EACH ROW EXECUTE FUNCTION public.sales_order_down_payment_currency();

ALTER TABLE "salesOrderDownPayment" ALTER COLUMN "currencyCode" SET NOT NULL;
ALTER TABLE "salesOrderDownPayment" ALTER COLUMN "exchangeRate" SET NOT NULL;
CREATE INDEX IF NOT EXISTS "salesOrderDownPayment_currencyCode_idx" ON "salesOrderDownPayment" ("currencyCode");

-- SAE's currency number: 1 pesos, 2 dollars (admin migration 780). Numbers 9
-- and 11 also occur (154 pedidos, 57 invoices, measured 2026-12-04); without
-- the copy's MONED01 they stay unknown and never match.
CREATE OR REPLACE FUNCTION public.sae_currency_code(p_num_moned TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE btrim(p_num_moned) WHEN '1' THEN 'MXN' WHEN '2' THEN 'USD' END;
$$;

-- An SAE document as it reads back: what sae_command_confirm compares with
-- what we asked SAE to register. A document's IMPORTE (FACTP01, FACTF01,
-- FACTC01) is its total with taxes in its own currency, TIPCAMB beside it:
-- measured 2026-12-04 in the copy, 2,723 of 2,727 dollar pedidos. Only the
-- receivables (CUEN_M01, CUEN_DET01) keep pesos in IMPORTE.
CREATE OR REPLACE FUNCTION public.sae_read_back(p_row JSONB, p_line_count INTEGER)
RETURNS JSONB
LANGUAGE sql IMMUTABLE
AS $$
  SELECT jsonb_build_object(
    'currency', sae_currency_code(p_row->>'NUM_MONED'),
    'amount', round((p_row->>'IMPORTE')::numeric, 2),
    'lineCount', p_line_count);
$$;
