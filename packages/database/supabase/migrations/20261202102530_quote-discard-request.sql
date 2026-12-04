-- Asking for a quote's discard opens its approval request in the same
-- transaction, whoever writes the status; the quote keeps where it was asked
-- from, so a rejection sends it back there. Binds only a company that enables
-- the quoteDiscard approval rule.

CREATE OR REPLACE FUNCTION quote_discard_origin()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_asked JSONB;
BEGIN
  IF NEW."status" = 'Discard Requested' THEN
    v_asked := CASE WHEN jsonb_typeof(NEW."customFields" -> 'descarte') = 'object'
                    THEN NEW."customFields" -> 'descarte' ELSE '{}'::jsonb END;
    NEW."customFields" := jsonb_set(
      CASE WHEN jsonb_typeof(NEW."customFields") = 'object' THEN NEW."customFields" ELSE '{}'::jsonb END,
      '{descarte}',
      v_asked || jsonb_build_object('anterior', OLD."status"::text));
    RETURN NEW;
  END IF;
  -- Out of Discard Requested: discarded, or back to where it was asked from.
  IF sales_order_requires(NEW."companyId", 'quoteDiscard')
     AND NEW."status" <> 'Cancelled'
     AND NEW."status"::text IS DISTINCT FROM (OLD."customFields" #>> '{descarte,anterior}') THEN
    RAISE EXCEPTION 'QUOTE_DISCARD_PENDING: the request is decided first' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "quote_discard_origin" ON "quote";
CREATE TRIGGER "quote_discard_origin"
  BEFORE UPDATE OF "status" ON "quote"
  FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status"
        AND (NEW."status" = 'Discard Requested' OR OLD."status" = 'Discard Requested'))
  EXECUTE FUNCTION quote_discard_origin();

-- Deferred: a decision moves the quote before it closes its request.
CREATE OR REPLACE FUNCTION quote_discard_request_sync()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_status TEXT;
  v_by TEXT;
BEGIN
  SELECT "status"::text, "updatedBy" INTO v_status, v_by FROM "quote"
   WHERE "id" = NEW."id" AND "companyId" = NEW."companyId";
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF v_status = 'Discard Requested' THEN
    IF sales_order_requires(NEW."companyId", 'quoteDiscard') AND v_by IS NOT NULL THEN
      INSERT INTO "approvalRequest"
        ("documentType", "documentId", "companyId", "requestedBy", "createdBy", "requestNotes", "status")
      SELECT 'quoteDiscard', NEW."id", NEW."companyId", v_by, v_by,
             NULLIF(btrim(NEW."customFields" #>> '{descarte,motivo}'), ''), 'Pending'
       WHERE NOT EXISTS (
         SELECT 1 FROM "approvalRequest" r
          WHERE r."companyId" = NEW."companyId" AND r."documentId" = NEW."id"
            AND r."documentType" = 'quoteDiscard' AND r."status" = 'Pending');
    END IF;
  ELSE
    UPDATE "approvalRequest" SET "status" = 'Cancelled', "updatedAt" = NOW(), "updatedBy" = v_by
     WHERE "companyId" = NEW."companyId" AND "documentId" = NEW."id"
       AND "documentType" = 'quoteDiscard' AND "status" = 'Pending';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS "quote_discard_request_sync" ON "quote";
CREATE CONSTRAINT TRIGGER "quote_discard_request_sync"
  AFTER UPDATE OF "status" ON "quote"
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status"
        AND (NEW."status" = 'Discard Requested' OR OLD."status" = 'Discard Requested'))
  EXECUTE FUNCTION quote_discard_request_sync();

REVOKE ALL ON FUNCTION quote_discard_origin() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION quote_discard_request_sync() FROM PUBLIC, anon, authenticated;
