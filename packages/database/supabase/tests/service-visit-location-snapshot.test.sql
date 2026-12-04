\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
DO $proof$
DECLARE
  grp text := 'location-group-' || id(); c text := 'location-company-' || id();
  customer_id text := 'location-customer-' || id(); other_customer text := 'location-other-' || id();
  type_id text := 'location-type-' || id(); address_id text := 'location-address-' || id();
  location_id text := 'location-site-' || id(); visit_id text := 'location-visit-' || id();
  historical_id text := 'location-history-' || id(); saved jsonb;
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Location','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES (c,'Location',grp,'USD','UTC');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES
    (customer_id,'LOC-1','Customer',c,'system'), (other_customer,'LOC-2','Other',c,'system');
  INSERT INTO address (id,"companyId","addressLine1",city) VALUES (address_id,c,'Original street','Original city');
  INSERT INTO "customerLocation" (id,"companyId","customerId","addressId",name)
    VALUES (location_id,c,customer_id,address_id,'Original site');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (type_id,'Service','Service',c,'system');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","customerLocationId","visitDate",slot,"companyId","createdBy",destination)
    VALUES (visit_id,type_id,customer_id,location_id,'2027-01-04','Morning',c,'system','Gate B');
  SELECT "locationSnapshot" INTO saved FROM "serviceVisit" WHERE id=visit_id;
  IF saved->>'name' <> 'Original site' OR saved->>'addressLine1' <> 'Original street' THEN RAISE EXCEPTION 'snapshot missing'; END IF;
  UPDATE "customerLocation" SET name='Changed site' WHERE id=location_id;
  UPDATE address SET "addressLine1"='Changed street' WHERE id=address_id;
  IF (SELECT "locationSnapshot" FROM "serviceVisit" WHERE id=visit_id) IS DISTINCT FROM saved THEN RAISE EXCEPTION 'snapshot followed master'; END IF;
  BEGIN
    UPDATE "serviceVisit" SET "locationSnapshot"='{}' WHERE id=visit_id;
    RAISE EXCEPTION 'snapshot was mutable';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    UPDATE "serviceVisit" SET destination='Other gate' WHERE id=visit_id;
    RAISE EXCEPTION 'destination was mutable';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","customerLocationId","visitDate",slot,"companyId","createdBy")
      VALUES (historical_id,type_id,other_customer,location_id,'2027-01-04','Morning',c,'system');
    RAISE EXCEPTION 'other customer location accepted';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 AND position('VISIT_OTHER_CUSTOMER' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy","locationSnapshot")
      VALUES (historical_id,type_id,customer_id,'2027-01-04','Morning',c,'system','{}');
    RAISE EXCEPTION 'caller supplied snapshot accepted';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  PERFORM set_config('app.backup_load','on',true);
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy","locationSnapshot")
    VALUES (historical_id,type_id,customer_id,'2027-01-04','Morning',c,'system',saved);
  PERFORM set_config('app.backup_load','',true);
  IF (SELECT "locationSnapshot" FROM "serviceVisit" WHERE id=historical_id) IS DISTINCT FROM saved THEN RAISE EXCEPTION 'restore changed snapshot'; END IF;
END
$proof$;
ROLLBACK;
