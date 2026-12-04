-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- An installation always belongs to an order (CIT-B11 / Citas R3).
-- Enforce it for every writer, including direct database and future API paths.
CREATE OR REPLACE FUNCTION service_visit_require_installation_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_kind "serviceVisitKind";
BEGIN
  -- Keep the type's rule stable until this visit write commits.
  SELECT t."kind" INTO v_kind FROM "serviceVisitType" t
   WHERE t."id" = NEW."visitTypeId" AND t."companyId" = NEW."companyId"
   FOR SHARE;
  IF NEW."salesOrderId" IS NULL AND v_kind = 'Installation' THEN
    RAISE EXCEPTION 'VISIT_ORDER_REQUIRED: an installation needs an order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Changing a type must not turn existing orderless visits into installations.
CREATE OR REPLACE FUNCTION service_visit_type_require_installation_order()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."kind" = 'Installation' AND OLD."kind" <> NEW."kind" AND EXISTS (
    SELECT 1 FROM "serviceVisit" v
     WHERE v."visitTypeId" = NEW."id" AND v."companyId" = NEW."companyId"
       AND v."salesOrderId" IS NULL
  ) THEN
    RAISE EXCEPTION 'VISIT_ORDER_REQUIRED: an installation needs an order' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_require_installation_order" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_require_installation_order"
  BEFORE INSERT OR UPDATE OF "companyId", "visitTypeId", "salesOrderId" ON "serviceVisit"
  FOR EACH ROW EXECUTE FUNCTION service_visit_require_installation_order();

DROP TRIGGER IF EXISTS "serviceVisitType_require_installation_order" ON "serviceVisitType";
CREATE TRIGGER "serviceVisitType_require_installation_order"
  BEFORE UPDATE OF "kind" ON "serviceVisitType"
  FOR EACH ROW EXECUTE FUNCTION service_visit_type_require_installation_order();

REVOKE ALL ON FUNCTION service_visit_require_installation_order() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION service_visit_type_require_installation_order() FROM PUBLIC, anon, authenticated;
