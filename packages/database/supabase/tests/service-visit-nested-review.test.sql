\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress"='true';
DO $proof$
DECLARE
  grp text := 'nested-review-group-' || id(); c text := 'nested-review-company-' || id();
  customer_id text := 'nested-review-customer-' || id(); type_id text := 'nested-review-type-' || id();
  admin_type text := 'nested-review-admin-' || id(); actor text := gen_random_uuid()::text;
  root_group text := 'nested-root-' || id(); leaf_group text := 'nested-leaf-' || id();
  crew_id text := 'nested-crew-' || id(); visit_id text := 'nested-visit-' || id();
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Nested review','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES (c,'Nested review',grp,'USD','UTC');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES (customer_id,'NESTED','Customer',c,'system');
  SET LOCAL session_replication_role=replica;
  INSERT INTO "user" (id,email) VALUES (actor,actor || '@synthetic.invalid');
  INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (admin_type,'Admin',c,'Admin');
  INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (actor,c,admin_type,true);
  INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (actor,c,'employee');
  SET LOCAL session_replication_role=origin;
  INSERT INTO "group" (id,name,"companyId") VALUES (root_group,'Root',c),(leaf_group,'Leaf',c);
  INSERT INTO membership ("groupId","memberGroupId") VALUES (root_group,leaf_group);
  INSERT INTO membership ("groupId","memberUserId") VALUES (leaf_group,actor);
  INSERT INTO crew (id,name,"companyId","groupId","createdBy") VALUES (crew_id,'Crew',c,root_group,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (type_id,'Service','Service',c,'system');
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
    VALUES (visit_id,type_id,customer_id,'2099-01-05','Morning',crew_id,c,'system');
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"='system' WHERE id=visit_id;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_id;
  BEGIN
    UPDATE "serviceVisit" SET status='Completed',"validatedBy"=actor,"validatedAt"=now(),"updatedBy"=actor WHERE id=visit_id;
    RAISE EXCEPTION 'nested crew member validated own work';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_OWN_CREW' IN SQLERRM)=0 THEN RAISE; END IF; END;
  BEGIN
    UPDATE "serviceVisit" SET status='In Progress',comment='Please fix',"updatedBy"=actor WHERE id=visit_id;
    RAISE EXCEPTION 'nested crew member returned own work';
  EXCEPTION WHEN check_violation THEN IF position('VISIT_OWN_CREW' IN SQLERRM)=0 THEN RAISE; END IF; END;
  DELETE FROM membership WHERE "groupId"=leaf_group AND "memberUserId"=actor;
  UPDATE "serviceVisit" SET status='Completed',"validatedBy"=actor,"validatedAt"=now(),"updatedBy"=actor WHERE id=visit_id;
END
$proof$;
ROLLBACK;
