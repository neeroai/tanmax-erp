-- A pedido worth nothing does not go to SAE (Javier 2026-12-04, card #757):
-- SAE would register an order with nothing to bill or collect. Same function
-- as 20261204100000_sae-release, plus the check before the request.
CREATE OR REPLACE FUNCTION public.sae_release_order(p_company_id TEXT, p_order_id TEXT, p_source_id TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order "salesOrder"%ROWTYPE;
  v_expected JSONB;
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

  v_expected := sales_order_sae_expected(p_company_id, p_order_id);
  IF coalesce((v_expected->>'amount')::NUMERIC, 0) <= 0 THEN
    RAISE EXCEPTION 'ORDER_SAE_ZERO_AMOUNT: an order worth nothing does not go to SAE' USING ERRCODE = '23514';
  END IF;

  RETURN sae_command_request(p_company_id, p_source_id, 'salesOrder', p_order_id, 'create', v_expected);
END;
$$;
