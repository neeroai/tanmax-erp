\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
DO $proof$
DECLARE
  grp text := 'historical-group-' || id(); c text := 'historical-company-' || id();
  customer_id text := 'historical-customer-' || id(); type_id text := 'historical-type-' || id();
  imported text := 'historical-imported-' || id(); current_visit text := 'historical-current-' || id();
  unknown_visit text := 'historical-unknown-' || id(); compatibility_visit text := 'historical-compatible-' || id();
  replacement_visit text := 'historical-replacement-' || id();
  imported_booking text := 'historical-booking-' || id(); current_booking text := 'compat-booking-' || id();
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Historical','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES (c,'Historical',grp,'USD','UTC');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES (customer_id,'HIST','Customer',c,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (type_id,'Service','Service',c,'system');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES
    (imported,type_id,customer_id,'2027-01-04','Morning',c,'system'),
    (current_visit,type_id,customer_id,'2027-01-05','Morning',c,'system'),
    (unknown_visit,type_id,customer_id,'2027-01-06','Morning',c,'system'),
    (compatibility_visit,type_id,customer_id,'2027-01-07','Morning',c,'system');
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id IN (imported,current_visit,unknown_visit,compatibility_visit);
  -- Unknown legacy appointments without reservations must not be assumed new.
  INSERT INTO "serviceVisitLegacyAppointment" ("companyId","serviceVisitId","externalId","legacySnapshot","createdBy")
    VALUES (c,unknown_visit,gen_random_uuid(),'{"synthetic":true}','system');
  PERFORM set_config('app.backup_load','on',true);
  INSERT INTO "serviceVisitRequest" ("companyId","customerId","visitTypeId",source,"requesterType","requesterId",description,status,"resultVisitId","idempotencyKey","requestPayload","createdBy")
    VALUES (c,customer_id,type_id,'portal','customer','synthetic','Request','converted',compatibility_visit,'synthetic','{}','system');
  PERFORM set_config('app.backup_load','',true);
  INSERT INTO "serviceVisitLegacyAppointment" ("companyId","serviceVisitId","externalId","legacySnapshot","createdBy",provenance)
    VALUES (c,compatibility_visit,gen_random_uuid(),'{"requiredDate":null,"title":null,"instructions":null,"destination":null}','system','carbon-compatibility');
  INSERT INTO "serviceVisitReservation" (id,"companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"sourceSnapshot","createdBy") VALUES
    (imported_booking,c,imported,'legacy-citas',gen_random_uuid(),'scheduled','2027-01-04T09:00Z','2027-01-04T10:00Z','UTC','{"source":"synthetic"}','system'),
    (current_booking,c,current_visit,'legacy-citas',gen_random_uuid(),'scheduled','2027-01-05T09:00Z','2027-01-05T10:00Z','UTC',NULL,'system');
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id IN (imported,current_visit,unknown_visit,compatibility_visit);
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=imported;
    RAISE EXCEPTION 'imported visit reported with no reconciliation';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_HISTORICAL_POLICY_PENDING' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    UPDATE "serviceVisitReservation" SET "sourceSnapshot"=NULL WHERE id=imported_booking;
    RAISE EXCEPTION 'import provenance removed';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=current_visit;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=compatibility_visit;
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=unknown_visit;
    RAISE EXCEPTION 'unknown appointment without reservation reported';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_HISTORICAL_POLICY_PENDING' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET status='Not Done',reason='No access',"updatedBy"='system' WHERE id=unknown_visit;
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy","rescheduledFromId")
    VALUES (replacement_visit,type_id,customer_id,'2027-01-08','Morning',c,'system',unknown_visit);
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=replacement_visit;
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id=replacement_visit;
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=replacement_visit;
    RAISE EXCEPTION 'replacement bypassed unreconciled historical provenance';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_HISTORICAL_POLICY_PENDING' IN SQLERRM)=0 THEN RAISE; END IF; END;
  IF (SELECT status FROM "serviceVisit" WHERE id=current_visit)<>'To Validate' THEN RAISE EXCEPTION 'compatibility UUID blocked a new Carbon visit'; END IF;
  BEGIN
    INSERT INTO "serviceVisitHistoricalPolicyReconciliation" ("companyId","reservationId","serviceVisitId","sourceSnapshot","completionPolicy","requiresSignature",evidence,"createdBy")
      SELECT c,imported_booking,imported,'{"source":"synthetic"}',"completionPolicy","requiresSignature",'{}','system' FROM "serviceVisit" WHERE id=imported;
    RAISE EXCEPTION 'unverified reconciliation accepted';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_HISTORICAL_POLICY_PENDING' IN SQLERRM)=0 THEN RAISE; END IF; END;
  -- Restore is the only currently supported writer, tested with synthetic data.
  PERFORM set_config('app.backup_load','on',true);
  INSERT INTO "serviceVisitHistoricalPolicyReconciliation" ("companyId","reservationId","serviceVisitId","sourceSnapshot","completionPolicy","requiresSignature",evidence,"createdBy")
    SELECT c,imported_booking,imported,'{"source":"synthetic"}',"completionPolicy","requiresSignature",'{"reconciled":true}','system' FROM "serviceVisit" WHERE id=imported;
  PERFORM set_config('app.backup_load','',true);
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=imported;
END
$proof$;
ROLLBACK;
