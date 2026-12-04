\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
SET LOCAL "storage.allow_delete_query"='true';

DO $proof$
DECLARE
  grp text := 'requirements-group-' || id(); company_id text := 'requirements-company-' || id();
  customer_id text := 'requirements-customer-' || id(); type_id text := 'requirements-type-' || id();
  visit_id text := 'requirements-visit-' || id(); next_id text := 'requirements-next-' || id();
  prefix text;
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Requirements','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES (company_id,'Requirements',grp,'USD','America/Mexico_City');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy")
    VALUES (customer_id,'REQUIREMENTS','Customer',company_id,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy","completionPolicy") VALUES
    (type_id,'Service','Service',company_id,'system','{"checklist":["Inspect","Finish"],"before":1,"after":2,"general":1}');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
    VALUES (visit_id,type_id,customer_id,'2027-01-04','Morning',company_id,'system');
  UPDATE "serviceVisitType" SET "completionPolicy"='{"checklist":[],"before":0,"after":0,"general":0}' WHERE id=type_id;
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
    VALUES (next_id,type_id,customer_id,'2027-01-05','Morning',company_id,'system');
  IF jsonb_array_length((SELECT "completionPolicy"->'checklist' FROM "serviceVisit" WHERE id=visit_id))<>2
     OR jsonb_array_length((SELECT "completionPolicy"->'checklist' FROM "serviceVisit" WHERE id=next_id))<>0 THEN
    RAISE EXCEPTION 'completion policy snapshot changed';
  END IF;
  BEGIN
    UPDATE "serviceVisitType" SET "completionPolicy"='{"checklist":[]}' WHERE id=type_id;
    RAISE EXCEPTION 'invalid policy accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE "serviceVisit" SET "completionPolicy"='{"checklist":[],"before":0,"after":0,"general":0}' WHERE id=visit_id;
    RAISE EXCEPTION 'snapshot modified';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
  INSERT INTO "serviceVisitChecklistMark" ("companyId","serviceVisitId",position,checked,"createdBy") VALUES
    (company_id,visit_id,0,true,'system'),(company_id,visit_id,1,true,'system');
  PERFORM service_visit_mark_checklist(company_id,visit_id,0,false,'system');
  PERFORM service_visit_mark_checklist(company_id,visit_id,0,true,'system');
  PERFORM service_visit_mark_checklist(company_id,visit_id,0,true,'system');
  IF (SELECT count(*) FROM "serviceVisitChecklistEvent" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id)<>4
    OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id AND sequence=3 AND position=0 AND "previousValue"=true AND "newValue"=false AND "createdBy"='system')
    OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id AND sequence=4 AND position=0 AND "previousValue"=false AND "newValue"=true AND "createdBy"='system') THEN
    RAISE EXCEPTION 'checklist audit did not preserve value changes in order';
  END IF;
  BEGIN
    UPDATE "serviceVisitChecklistEvent" SET "newValue"=false WHERE "companyId"=company_id AND "serviceVisitId"=visit_id;
    RAISE EXCEPTION 'checklist history modified';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_LOG_IMMUTABLE' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO "serviceVisitChecklistEvent" ("companyId","serviceVisitId",sequence,position,"newValue","createdBy")
      VALUES (company_id,visit_id,100,0,true,'system');
    RAISE EXCEPTION 'forged checklist history accepted';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_LOG_IMMUTABLE' IN SQLERRM)=0 THEN RAISE; END IF; END;
  INSERT INTO storage.buckets (id,name,public) VALUES (company_id,company_id,false) ON CONFLICT DO NOTHING;
  prefix := company_id || '/service-visit/' || visit_id || '/evidence/';
  INSERT INTO storage.objects (bucket_id,name,metadata) VALUES
    (company_id,prefix || 'before/one.png','{"mimetype":"image/png"}'),
    (company_id,prefix || 'after/one.png','{"mimetype":"image/png"}'),
    (company_id,prefix || 'after/not-a-photo.pdf','{"mimetype":"application/pdf"}'),
    (company_id,prefix || 'general/one.png','{"mimetype":"image/png"}');
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
    RAISE EXCEPTION 'reported without required photo';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_REQUIREMENTS_PENDING' IN SQLERRM)=0 THEN RAISE; END IF; END;
  INSERT INTO storage.objects (bucket_id,name,metadata)
    VALUES (company_id,prefix || 'after/two.png','{"mimetype":"image/png"}');
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
  BEGIN
    UPDATE "serviceVisitChecklistMark" SET checked=false WHERE "serviceVisitId"=visit_id AND position=0;
    RAISE EXCEPTION 'closed checklist changed';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM storage.objects WHERE bucket_id=company_id AND name=prefix || 'before/one.png';
    RAISE EXCEPTION 'closed evidence deleted';
  EXCEPTION WHEN insufficient_privilege THEN IF position('VISIT_CLOSED' IN SQLERRM)=0 THEN RAISE; END IF; END;
  -- Restore inserts historical checklist rows after the visit has closed.
  -- Its marker must not remain enabled for later application writes.
  PERFORM set_config('app.backup_load','on',true);
  DELETE FROM "serviceVisitChecklistEvent" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id;
  DELETE FROM "serviceVisitChecklistMark" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id;
  INSERT INTO "serviceVisitChecklistMark" ("companyId","serviceVisitId",position,checked,"createdBy") VALUES
    (company_id,visit_id,0,true,'system'),(company_id,visit_id,1,true,'system');
  INSERT INTO "serviceVisitChecklistEvent" ("companyId","serviceVisitId",sequence,position,"previousValue","newValue","createdBy")
    VALUES (company_id,visit_id,1,0,NULL,true,'system');
  PERFORM set_config('app.backup_load','',true);
  BEGIN
    DELETE FROM "serviceVisitChecklistMark" WHERE "companyId"=company_id AND "serviceVisitId"=visit_id;
    RAISE EXCEPTION 'restored checklist lost its write guard';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
END
$proof$;
ROLLBACK;
