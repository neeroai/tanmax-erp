-- SPDX-License-Identifier: AGPL-3.0-only
-- A piece may only reference a line of its visit's order and company.
-- Refuse existing inconsistencies rather than silently rewriting evidence.
CREATE OR REPLACE FUNCTION service_visit_piece_order_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  line_company text;
  line_order text;
  visit_order text;
BEGIN
  IF NEW."salesOrderLineId" IS NULL THEN RETURN NEW; END IF;
  -- Lock the line first. A line update cannot pass its guard until this
  -- transaction has committed, and the visit guard serializes parent changes.
  SELECT l."companyId", l."salesOrderId" INTO line_company, line_order
    FROM "salesOrderLine" l WHERE l.id = NEW."salesOrderLineId" FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: missing order line' USING ERRCODE = '23514';
  END IF;
  PERFORM 1 FROM "serviceVisit" v
    WHERE (v.id = NEW."serviceVisitId" AND v."companyId" = NEW."companyId")
       OR (TG_OP = 'UPDATE' AND v.id = OLD."serviceVisitId" AND v."companyId" = OLD."companyId")
    ORDER BY v."companyId", v.id FOR UPDATE;
  SELECT v."salesOrderId" INTO visit_order FROM "serviceVisit" v
    WHERE v.id = NEW."serviceVisitId" AND v."companyId" = NEW."companyId";
  IF NOT FOUND OR line_company IS DISTINCT FROM NEW."companyId"
     OR line_order IS DISTINCT FROM visit_order THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: line does not belong to the visit order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION service_visit_piece_line_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."salesOrderId" IS NOT DISTINCT FROM OLD."salesOrderId"
     AND NEW."companyId" IS NOT DISTINCT FROM OLD."companyId" THEN RETURN NEW; END IF;
  PERFORM 1 FROM "serviceVisit" v JOIN "serviceVisitPiece" p
    ON p."serviceVisitId" = v.id AND p."companyId" = v."companyId"
    WHERE p."salesOrderLineId" = OLD.id ORDER BY v."companyId", v.id FOR UPDATE OF v;
  IF EXISTS (SELECT 1 FROM "serviceVisitPiece" p JOIN "serviceVisit" v
    ON v.id = p."serviceVisitId" AND v."companyId" = p."companyId"
    WHERE p."salesOrderLineId" = OLD.id
      AND (p."companyId" IS DISTINCT FROM NEW."companyId"
        OR v."salesOrderId" IS DISTINCT FROM NEW."salesOrderId")) THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: line is linked to a different visit order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION service_visit_piece_parent_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."salesOrderId" IS NOT DISTINCT FROM OLD."salesOrderId"
     AND NEW."companyId" IS NOT DISTINCT FROM OLD."companyId" THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitPiece" p JOIN "salesOrderLine" l
    ON l.id = p."salesOrderLineId"
    WHERE p."serviceVisitId" = OLD.id AND p."companyId" = OLD."companyId"
      AND (l."companyId" IS DISTINCT FROM NEW."companyId"
        OR l."salesOrderId" IS DISTINCT FROM NEW."salesOrderId")) THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: visit has pieces from a different order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitPiece_00_order_guard" ON "serviceVisitPiece";
CREATE TRIGGER "serviceVisitPiece_00_order_guard" BEFORE INSERT OR UPDATE ON "serviceVisitPiece"
FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
EXECUTE FUNCTION service_visit_piece_order_guard();
DROP TRIGGER IF EXISTS "salesOrderLine_service_visit_piece_guard" ON "salesOrderLine";
CREATE TRIGGER "salesOrderLine_service_visit_piece_guard" BEFORE UPDATE OF "salesOrderId", "companyId" ON "salesOrderLine"
FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
EXECUTE FUNCTION service_visit_piece_line_guard();
DROP TRIGGER IF EXISTS "serviceVisit_00_piece_order_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_00_piece_order_guard" BEFORE UPDATE OF "salesOrderId", "companyId" ON "serviceVisit"
FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
EXECUTE FUNCTION service_visit_piece_parent_guard();

-- Run after installing all guards so any earlier racing write is included.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "serviceVisitPiece" p
    LEFT JOIN "serviceVisit" v ON v.id = p."serviceVisitId" AND v."companyId" = p."companyId"
    LEFT JOIN "salesOrderLine" l ON l.id = p."salesOrderLineId"
    WHERE p."salesOrderLineId" IS NOT NULL
      AND (v.id IS NULL OR l.id IS NULL OR l."companyId" IS DISTINCT FROM p."companyId"
        OR l."salesOrderId" IS DISTINCT FROM v."salesOrderId")
  ) THEN
    RAISE EXCEPTION 'VISIT_PIECE_ORDER_MISMATCH: existing pieces require reconciliation' USING ERRCODE = '23514';
  END IF;
END;
$$;
