-- Forked from 20261202200531_service-visit-installation-order.sql. A used
-- family's meaning is historical: changing it would reinterpret visits and
-- requests. Type locks make the first use serialize with a family change.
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
  IF OLD."kind" IS DISTINCT FROM NEW."kind" AND (
    EXISTS (SELECT 1 FROM "serviceVisit" v
      WHERE v."visitTypeId" = NEW."id" AND v."companyId" = NEW."companyId") OR
    EXISTS (SELECT 1 FROM "serviceVisitRequest" r
      WHERE r."visitTypeId" = NEW."id" AND r."companyId" = NEW."companyId")
  ) THEN
    RAISE EXCEPTION 'VISIT_TYPE_IN_USE: create another type to change the family' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION service_visit_lock_type()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM "serviceVisitType"
    WHERE "id" = NEW."visitTypeId" AND "companyId" = NEW."companyId" FOR SHARE;
  RETURN NEW;
END;
$$;

-- PostgreSQL runs same-kind triggers by name; the lock precedes visit_guard.
DROP TRIGGER IF EXISTS "serviceVisit_00_lock_type" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_00_lock_type"
  BEFORE INSERT OR UPDATE OF "visitTypeId", "companyId" ON "serviceVisit"
  FOR EACH ROW EXECUTE FUNCTION service_visit_lock_type();
DROP TRIGGER IF EXISTS "serviceVisitRequest_00_lock_type" ON "serviceVisitRequest";
CREATE TRIGGER "serviceVisitRequest_00_lock_type"
  BEFORE INSERT OR UPDATE OF "visitTypeId", "companyId" ON "serviceVisitRequest"
  FOR EACH ROW EXECUTE FUNCTION service_visit_lock_type();
REVOKE ALL ON FUNCTION service_visit_lock_type() FROM PUBLIC, anon, authenticated;
