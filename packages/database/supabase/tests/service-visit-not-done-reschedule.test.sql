\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
DO $proof$
DECLARE
  grp text := 'notdone-group-' || id(); c text := 'notdone-company-' || id();
  customer_id text := 'notdone-customer-' || id(); type_id text := 'notdone-type-' || id();
  old_id text := 'notdone-old-' || id(); next_id text := 'notdone-next-' || id();
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Not done','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES (c,'Not done',grp,'USD','UTC');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES (customer_id,'NOTDONE','Customer',c,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (type_id,'Service','Service',c,'system');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
    VALUES (old_id,type_id,customer_id,'2027-01-04','Morning',c,'system');
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=old_id;
  UPDATE "serviceVisit" SET status='Not Done',reason='Site unavailable',"updatedBy"='system' WHERE id=old_id;
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy","rescheduledFromId")
    VALUES (next_id,type_id,customer_id,'2027-01-05','Morning',c,'system',old_id);
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=next_id;
  IF NOT EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=old_id AND status='Not Done' AND reason='Site unavailable')
    OR NOT EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=next_id AND status='Scheduled' AND "rescheduledFromId"=old_id) THEN
    RAISE EXCEPTION 'not-done visit or replacement lost its history';
  END IF;
END
$proof$;
ROLLBACK;
