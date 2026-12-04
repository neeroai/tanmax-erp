-- What goes to SAE (decisions d03, d05, d06 and d14, Javier 2026-12-04; card
-- #757). The procedures that write SAE directly stay off (NeeroSync
-- Salida = $false, admin repo agents/neerosync/NeeroSync.config.psd1): a person
-- registers each approved document with SAE's normal operation, from the work
-- list below, and captures the key SAE gave it; sae_command_confirm (#751)
-- confirms it only when the document read back matches.
-- A pedido is a money operation (d05: SAE's trigger also creates the
-- receivable): it needs the money permission in the app and, when the company
-- asks for it, an approved release.

ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'salesOrderSaeRelease';

-- What SAE must read back for a pedido: its total with taxes in its own
-- currency (Carbon's converted line amounts) and how many product lines it has.
CREATE OR REPLACE FUNCTION public.sales_order_sae_expected(p_company_id TEXT, p_order_id TEXT)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'amount', round(coalesce((
      SELECT sum((1 + coalesce(l."taxPercent", 0))
                 * (coalesce(l."saleQuantity", 0) * coalesce(l."convertedUnitPrice", 0)
                    + coalesce(l."convertedShippingCost", 0) + coalesce(l."convertedAddOnCost", 0))
                 + coalesce(l."convertedNonTaxableAddOnCost", 0))
      FROM "salesOrderLine" l
      WHERE l."salesOrderId" = o."id" AND l."companyId" = o."companyId"
        AND l."salesOrderLineType" <> 'Comment'), 0)
      + coalesce(sh."shippingCost", 0) * coalesce(o."exchangeRate", 1), 2),
    'currency', coalesce(o."currencyCode", c."baseCurrencyCode"),
    'lineCount', (
      SELECT count(*) FROM "salesOrderLine" l
      WHERE l."salesOrderId" = o."id" AND l."companyId" = o."companyId"
        AND l."salesOrderLineType" <> 'Comment'))
  FROM "salesOrder" o
  JOIN "company" c ON c."id" = o."companyId"
  LEFT JOIN "salesOrderShipment" sh ON sh."id" = o."id" AND sh."companyId" = o."companyId"
  WHERE o."id" = p_order_id AND o."companyId" = p_company_id;
$$;

-- Puts an approved pedido on the list to register in SAE. Released twice it
-- is the same request. Server only: the app checks the money permission.
CREATE OR REPLACE FUNCTION public.sae_release_order(p_company_id TEXT, p_order_id TEXT, p_source_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order "salesOrder"%ROWTYPE;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_release_order is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT * INTO v_order FROM "salesOrder"
    WHERE "id" = p_order_id AND "companyId" = p_company_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sales order % not found', p_order_id;
  END IF;
  IF v_order."status" IN ('Draft', 'Needs Approval', 'Cancelled', 'Closed') THEN
    RAISE EXCEPTION 'ORDER_SAE_NOT_APPROVED: only an approved order goes to SAE' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "saeKey" k
    WHERE k."companyId" = p_company_id AND k."sourceId" = p_source_id
      AND k."recordType" = 'customer' AND k."recordId" = v_order."customerId"
  ) THEN
    RAISE EXCEPTION 'ORDER_CUSTOMER_NOT_IN_SAE: register the customer in SAE first' USING ERRCODE = '23514';
  END IF;
  IF sales_order_requires(p_company_id, 'salesOrderSaeRelease')
     AND NOT sales_order_approved(p_company_id, p_order_id, 'salesOrderSaeRelease') THEN
    RAISE EXCEPTION 'ORDER_SAE_RELEASE_NOT_APPROVED: sending this order to SAE needs an approved request' USING ERRCODE = '23514';
  END IF;

  RETURN sae_command_request(p_company_id, p_source_id, 'salesOrder', p_order_id, 'create',
    sales_order_sae_expected(p_company_id, p_order_id));
END;
$$;

REVOKE ALL ON FUNCTION public.sae_release_order(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sales_order_sae_expected(TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sae_release_order(TEXT, TEXT, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.sales_order_sae_expected(TEXT, TEXT) TO service_role;

-- The work list of whoever registers in SAE, per active SAE source:
-- customers SAE does not have yet (those with an approved quote or pedido),
-- approved quotes without an SAE key, and released pedidos not yet confirmed.
CREATE OR REPLACE VIEW "saeWorkList" WITH (security_invoker = true) AS
WITH src AS (
  SELECT s."id" AS "sourceId", s."companyId" FROM "saeSource" s WHERE s."active"
), approved_quote AS (
  SELECT q."id", q."companyId", q."quoteId", q."customerId" FROM "quote" q
  WHERE q."status" IN ('Approved', 'Sent', 'Viewed', 'Accepted', 'Ordered', 'Partial')
), approved_order AS (
  SELECT o."id", o."companyId", o."salesOrderId", o."customerId" FROM "salesOrder" o
  WHERE o."status" NOT IN ('Draft', 'Needs Approval', 'Cancelled', 'Closed')
)
SELECT src."companyId", src."sourceId", 'customer' AS "recordType", c."id" AS "recordId",
       coalesce(c."readableId", c."name") AS "readableId", 'ToRegister' AS "state", NULL::TEXT AS "commandId"
FROM src JOIN "customer" c ON c."companyId" = src."companyId"
WHERE (EXISTS (SELECT 1 FROM approved_quote q WHERE q."customerId" = c."id" AND q."companyId" = c."companyId")
    OR EXISTS (SELECT 1 FROM approved_order o WHERE o."customerId" = c."id" AND o."companyId" = c."companyId"))
  AND NOT EXISTS (SELECT 1 FROM "saeKey" k WHERE k."sourceId" = src."sourceId" AND k."recordType" = 'customer' AND k."recordId" = c."id")
UNION ALL
SELECT src."companyId", src."sourceId", 'quote', q."id", q."quoteId",
       coalesce(cmd."status", 'ToRegister'), cmd."id"
FROM src JOIN approved_quote q ON q."companyId" = src."companyId"
LEFT JOIN "saeCommand" cmd ON cmd."sourceId" = src."sourceId" AND cmd."recordType" = 'quote'
  AND cmd."recordId" = q."id" AND cmd."status" IN ('Requested', 'Mismatch')
WHERE NOT EXISTS (SELECT 1 FROM "saeKey" k WHERE k."sourceId" = src."sourceId" AND k."recordType" = 'quote' AND k."recordId" = q."id")
UNION ALL
SELECT src."companyId", src."sourceId", 'salesOrder', o."id", o."salesOrderId", cmd."status", cmd."id"
FROM src JOIN "saeCommand" cmd ON cmd."sourceId" = src."sourceId" AND cmd."recordType" = 'salesOrder'
  AND cmd."status" IN ('Requested', 'Mismatch')
JOIN "salesOrder" o ON o."id" = cmd."recordId" AND o."companyId" = src."companyId";
