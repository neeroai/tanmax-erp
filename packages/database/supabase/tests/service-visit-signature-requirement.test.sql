\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL "storage.allow_delete_query" = 'true';

DO $proof$
DECLARE
  grp text := 'signature-rule-group-' || id();
  company_id text := 'signature-rule-company-' || id();
  customer_id text := 'signature-rule-customer-' || id();
  type_id text := 'signature-rule-type-' || id();
  visit_id text := 'signature-rule-visit-' || id();
  second_id text := 'signature-rule-second-' || id();
  signature_path text;
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Signature rule','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES (company_id,'Signature rule',grp,'USD','America/Mexico_City');
  SET LOCAL session_replication_role=replica;
  INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (company_id || '-admin','Admin',company_id,'Admin');
  INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES ('system',company_id,company_id || '-admin',true);
  INSERT INTO "userToCompany" ("userId","companyId",role) VALUES ('system',company_id,'employee');
  SET LOCAL session_replication_role=origin;
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy")
    VALUES (customer_id,'SIGNATURE-RULE','Customer',company_id,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"requiresSignature","companyId","createdBy")
    VALUES (type_id,'Service','Service',true,company_id,'system');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
    VALUES (visit_id,type_id,customer_id,'2027-01-04','Morning',company_id,'system');
  UPDATE "serviceVisitType" SET "requiresSignature"=false WHERE id=type_id AND "companyId"=company_id;
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
    VALUES (second_id,type_id,customer_id,'2027-01-05','Morning',company_id,'system');
  IF NOT (SELECT "requiresSignature" FROM "serviceVisit" WHERE id=visit_id)
     OR (SELECT "requiresSignature" FROM "serviceVisit" WHERE id=second_id) THEN
    RAISE EXCEPTION 'visit did not keep its type requirement snapshot';
  END IF;
  BEGIN
    UPDATE "serviceVisit" SET "requiresSignature"=false WHERE id=visit_id;
    RAISE EXCEPTION 'snapshot was changed';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_TRANSITION' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
    RAISE EXCEPTION 'reported without signature';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_SIGNATURE_REQUIRED' IN SQLERRM)=0 THEN RAISE; END IF; END;
  signature_path := company_id || '/service-visit/' || visit_id || '/signatures/token.png';
  UPDATE "serviceVisit" SET "signaturePath"=signature_path,"signedByName"='Synthetic',"updatedBy"='system' WHERE id=visit_id;
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
    RAISE EXCEPTION 'reported with missing signature object';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_SIGNATURE_REQUIRED' IN SQLERRM)=0 THEN RAISE; END IF; END;
  INSERT INTO storage.buckets (id,name,public) VALUES (company_id,company_id,false) ON CONFLICT DO NOTHING;
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_id,company_id || '/service-visit/' || visit_id || '/evidence.png');
  UPDATE "serviceVisit" SET "signaturePath"=company_id || '/service-visit/' || visit_id || '/evidence.png' WHERE id=visit_id;
  BEGIN
    UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
    RAISE EXCEPTION 'an ordinary evidence file was accepted as a signature';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_SIGNATURE_REQUIRED' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET "signaturePath"=signature_path WHERE id=visit_id;
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_id,signature_path);
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
  -- A trusted service-role deletion demonstrates that final review rechecks the
  -- physical metadata instead of accepting a stale path.
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  DELETE FROM storage.objects WHERE bucket_id=company_id AND name=signature_path;
  PERFORM set_config('request.jwt.claims','{}',true);
  BEGIN
    UPDATE "serviceVisit" SET status='Completed',"validatedBy"='system',"validatedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
    RAISE EXCEPTION 'validated with missing signature object';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_SIGNATURE_REQUIRED' IN SQLERRM)=0 THEN RAISE; END IF; END;
  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_id,signature_path);
  PERFORM set_config('request.jwt.claims','{}',true);
  UPDATE "serviceVisit" SET status='Completed',"validatedBy"='system',"validatedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
  IF (SELECT status FROM "serviceVisit" WHERE id=visit_id) <> 'Completed' THEN
    RAISE EXCEPTION 'valid signature did not allow review';
  END IF;
END
$proof$;
ROLLBACK;
