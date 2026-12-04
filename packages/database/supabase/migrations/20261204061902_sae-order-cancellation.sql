-- A pedido SAE cancels is cancelled here too (decision d11, Javier
-- 2026-12-04; register PLA-F11): SAE wins, Carbon's guards must not block it,
-- and a case opens so a person reviews the work already done on the order.

-- One open SAE-cancellation case per order.
CREATE UNIQUE INDEX IF NOT EXISTS "saeReconciliation_open_cancellation_key"
  ON "saeReconciliation" ("companyId", "recordType", "recordId")
  WHERE "status" = 'Open' AND "differences" ? 'cancelledInSae';

-- From 20261202071842_sales-order-down-payments: a person still needs an
-- approved request; a cancellation SAE made, recorded with its open case,
-- does not.
CREATE OR REPLACE FUNCTION sales_order_cancellation_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "saeReconciliation" r
    WHERE r."companyId" = NEW."companyId" AND r."recordType" = 'salesOrder'
      AND r."recordId" = NEW."id" AND r."status" = 'Open'
      AND r."differences" ? 'cancelledInSae'
  ) THEN
    RETURN NULL;
  END IF;
  IF sales_order_requires(NEW."companyId", 'salesOrderCancellation')
     AND NOT sales_order_approved(NEW."companyId", NEW."id", 'salesOrderCancellation') THEN
    RAISE EXCEPTION 'ORDER_CANCELLATION_NOT_APPROVED: cancelling needs an approved request' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

-- Records that SAE cancelled the order behind an SAE key. Returns Cancelled
-- (also when it already was) or Unlinked (no order of ours has that key).
CREATE OR REPLACE FUNCTION public.sae_order_cancelled(
  p_company_id TEXT, p_source_id TEXT, p_sae_key TEXT
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order_id TEXT;
  v_status "salesOrderStatus";
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_order_cancelled is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  SELECT k."recordId" INTO v_order_id FROM "saeKey" k
    WHERE k."companyId" = p_company_id AND k."sourceId" = p_source_id
      AND k."recordType" = 'salesOrder' AND k."saeKey" = p_sae_key;
  IF v_order_id IS NULL THEN RETURN 'Unlinked'; END IF;

  SELECT "status" INTO v_status FROM "salesOrder"
    WHERE "id" = v_order_id AND "companyId" = p_company_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'Unlinked'; END IF;
  IF v_status = 'Cancelled' THEN RETURN 'Cancelled'; END IF;

  INSERT INTO "saeReconciliation" ("companyId", "sourceId", "recordType", "recordId", "differences")
    VALUES (p_company_id, p_source_id, 'salesOrder', v_order_id,
      jsonb_build_object('cancelledInSae', jsonb_build_object(
        'saeKey', p_sae_key, 'statusBefore', v_status)))
    ON CONFLICT ("companyId", "recordType", "recordId")
      WHERE "status" = 'Open' AND "differences" ? 'cancelledInSae' DO NOTHING;

  UPDATE "salesOrder" SET "status" = 'Cancelled', "updatedBy" = 'system', "updatedAt" = now()
    WHERE "id" = v_order_id AND "companyId" = p_company_id;
  RETURN 'Cancelled';
END;
$$;

REVOKE ALL ON FUNCTION public.sae_order_cancelled(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sae_order_cancelled(TEXT, TEXT, TEXT) TO service_role;
