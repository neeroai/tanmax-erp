\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
DO $proof$
DECLARE
  grp text := 'review-role-group-' || id(); a text := 'review-role-a-' || id(); b text := 'review-role-b-' || id();
  cust text := 'review-role-customer-' || id(); vtype text := 'review-role-visit-type-' || id();
  admin_type text := 'review-role-admin-' || id(); tech_type text := 'review-role-tech-' || id(); other_type text := 'review-role-other-' || id();
  crew_group text := 'review-role-crew-group-' || id(); crew_id text := 'review-role-crew-' || id(); visit_id text := 'review-role-visit-' || id();
  admin_id text := gen_random_uuid()::text; own_id text := gen_random_uuid()::text; inactive_id text := gen_random_uuid()::text;
  technician_id text := gen_random_uuid()::text; other_id text := gen_random_uuid()::text; actor text; target text;
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Review roles','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES (a,'A',grp,'USD','UTC'),(b,'B',grp,'USD','UTC');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES (cust,'REVIEW','Customer',a,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (vtype,'Service','Service',a,'system');
  SET LOCAL session_replication_role=replica;
  INSERT INTO "user" (id,email) VALUES (admin_id,admin_id||'@synthetic.invalid'),(own_id,own_id||'@synthetic.invalid'),
    (inactive_id,inactive_id||'@synthetic.invalid'),(technician_id,technician_id||'@synthetic.invalid'),(other_id,other_id||'@synthetic.invalid');
  INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES
    (admin_type,'Admin',a,'Admin'),(tech_type,'Technician',a,NULL),(other_type,'Admin',b,'Admin');
  INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES
    (admin_id,a,admin_type,true),(own_id,a,admin_type,true),(inactive_id,a,admin_type,false),
    (technician_id,a,tech_type,true),(other_id,b,other_type,true);
  INSERT INTO "userToCompany" ("userId","companyId",role) VALUES
    (admin_id,a,'employee'),(own_id,a,'employee'),(inactive_id,a,'employee'),(technician_id,a,'employee'),(other_id,b,'employee');
  INSERT INTO "group" (id,name,"companyId") VALUES (crew_group,'Crew',a);
  INSERT INTO crew (id,name,"companyId","groupId","createdBy") VALUES (crew_id,'Crew',a,crew_group,'system');
  INSERT INTO membership ("groupId","memberUserId") VALUES (crew_group,own_id);
  SET LOCAL session_replication_role=origin;
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
    VALUES (visit_id,vtype,cust,'2027-01-04','Morning',crew_id,a,'system');
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
  FOREACH actor IN ARRAY ARRAY[technician_id,inactive_id,other_id] LOOP
    FOREACH target IN ARRAY ARRAY['Completed','In Progress'] LOOP
      BEGIN
        UPDATE "serviceVisit" SET status=target::"serviceVisitStatus", "validatedBy"=CASE WHEN target='Completed' THEN actor ELSE NULL END,
          "validatedAt"=CASE WHEN target='Completed' THEN now() ELSE NULL END, "updatedBy"=actor WHERE id=visit_id;
        RAISE EXCEPTION 'unauthorized reviewer accepted';
      EXCEPTION WHEN check_violation THEN IF position('VISIT_REVIEWER_ROLE' IN SQLERRM)=0 THEN RAISE; END IF; END;
    END LOOP;
  END LOOP;
  BEGIN
    UPDATE "serviceVisit" SET status='In Progress',"updatedBy"=own_id WHERE id=visit_id;
    RAISE EXCEPTION 'own crew reviewer accepted';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_OWN_CREW' IN SQLERRM)=0 THEN RAISE; END IF; END;
  UPDATE "serviceVisit" SET status='In Progress',"updatedBy"=admin_id WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='Completed',"validatedBy"=admin_id,"validatedAt"=now(),"updatedBy"=admin_id WHERE id=visit_id;
  IF (SELECT status FROM "serviceVisit" WHERE id=visit_id)<>'Completed' THEN RAISE EXCEPTION 'active admin review refused'; END IF;
END
$proof$;
ROLLBACK;
