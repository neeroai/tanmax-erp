-- Capturing the key SAE gave a document (card #757). The person types only
-- the key; the document is read from the SAE copy (saeInbound) and compared
-- with what we asked SAE to register (sae_command_confirm, #751). Returns
-- Confirmed or Mismatch.
--   customer: the copy must have the account (CLIE01) and, when we hold a
--             fiscal profile, the same RFC;
--   salesOrder: the pedido must be released (sae_release_order); its document
--             is FACTP01 and its lines PAR_FACTP01;
--   quote: not yet. The copy carries FACTC01 but no quote lines
--             (PAR_FACTC01), so a quote could never match on its line count.
CREATE OR REPLACE FUNCTION public.sae_capture_key(
  p_company_id TEXT, p_source_id TEXT, p_record_type TEXT, p_record_id TEXT, p_sae_key TEXT
) RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_doc JSONB;
  v_lines INTEGER;
  v_command TEXT;
  v_rfc TEXT;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_capture_key is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF p_record_type = 'customer' THEN
    SELECT i."data" INTO v_doc FROM "saeInbound" i
      WHERE i."sourceId" = p_source_id AND i."saeTable" = 'CLIE01'
        AND i."data"->>'CLAVE' = p_sae_key AND i."deletedAt" IS NULL;
    IF v_doc IS NULL THEN
      RAISE EXCEPTION 'SAE_NOT_IN_COPY: the SAE copy has no account %; try again after the next copy', p_sae_key
        USING ERRCODE = '23514';
    END IF;
    SELECT f."rfc" INTO v_rfc FROM "customerFiscalProfileCurrent" f
      WHERE f."companyId" = p_company_id AND f."customerId" = p_record_id;
    IF v_rfc IS NOT NULL AND btrim(coalesce(v_doc->>'RFC', '')) <> '' AND btrim(v_doc->>'RFC') <> v_rfc THEN
      RAISE EXCEPTION 'SAE_RFC_DIFFERS: account % has RFC %, this customer %', p_sae_key, btrim(v_doc->>'RFC'), v_rfc
        USING ERRCODE = '23514';
    END IF;
    INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
      VALUES (p_company_id, p_source_id, 'customer', p_record_id, p_sae_key)
      ON CONFLICT ("sourceId", "recordType", "saeKey") DO NOTHING;
    IF NOT EXISTS (SELECT 1 FROM "saeKey" WHERE "sourceId" = p_source_id AND "recordType" = 'customer'
                   AND "saeKey" = p_sae_key AND "recordId" = p_record_id) THEN
      RAISE EXCEPTION 'SAE_KEY_TAKEN: account % belongs to another customer', p_sae_key USING ERRCODE = '23514';
    END IF;
    RETURN 'Confirmed';
  END IF;

  IF p_record_type = 'quote' THEN
    RAISE EXCEPTION 'SAE_QUOTE_LINES_NOT_COPIED: the SAE copy has no quote lines yet (PAR_FACTC01)'
      USING ERRCODE = 'feature_not_supported';
  END IF;

  IF p_record_type <> 'salesOrder' THEN
    RAISE EXCEPTION 'Capturing an SAE key for % is not supported', p_record_type USING ERRCODE = 'feature_not_supported';
  END IF;

  SELECT c."id" INTO v_command FROM "saeCommand" c
    WHERE c."companyId" = p_company_id AND c."sourceId" = p_source_id AND c."recordType" = 'salesOrder'
      AND c."recordId" = p_record_id AND c."operation" = 'create' AND c."status" IN ('Requested', 'Mismatch');
  IF v_command IS NULL THEN
    RAISE EXCEPTION 'SAE_NOT_RELEASED: release the order to SAE first' USING ERRCODE = '23514';
  END IF;
  SELECT i."data" INTO v_doc FROM "saeInbound" i
    WHERE i."sourceId" = p_source_id AND i."saeTable" = 'FACTP01'
      AND i."data"->>'CVE_DOC' = p_sae_key AND i."deletedAt" IS NULL;
  IF v_doc IS NULL THEN
    RAISE EXCEPTION 'SAE_NOT_IN_COPY: the SAE copy has no pedido %; try again after the next copy', p_sae_key
      USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO v_lines FROM "saeInbound" i
    WHERE i."sourceId" = p_source_id AND i."saeTable" = 'PAR_FACTP01'
      AND i."data"->>'CVE_DOC' = p_sae_key AND i."deletedAt" IS NULL;
  RETURN sae_command_confirm(p_company_id, v_command, p_sae_key, sae_read_back(v_doc, v_lines));
END;
$$;

CREATE INDEX IF NOT EXISTS "saeInbound_doc_idx" ON "saeInbound" ("sourceId", "saeTable", ("data"->>'CVE_DOC'));
REVOKE ALL ON FUNCTION public.sae_capture_key(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sae_capture_key(TEXT, TEXT, TEXT, TEXT, TEXT) TO service_role;
