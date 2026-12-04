\set ON_ERROR_STOP on
BEGIN;

SET LOCAL session_replication_role=replica;
INSERT INTO company (id,name,timezone,"baseCurrencyCode") VALUES ('field-review-test','Synthetic','UTC','USD');
INSERT INTO "user" (id,email) VALUES ('00000000-0000-0000-0000-000000000001','reviewer@synthetic.invalid');
INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES ('field-review-admin','Admin','field-review-test','Admin');
INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES ('00000000-0000-0000-0000-000000000001','field-review-test','field-review-admin',true);
INSERT INTO "userToCompany" ("userId","companyId",role) VALUES ('00000000-0000-0000-0000-000000000001','field-review-test','employee');
SET LOCAL session_replication_role=origin;

-- Exercise the installed guard with isolated rows and synthetic JWT claims.
-- The temporary table mirrors only the fields the guard reads, so the test
-- does not need customer data, crews, or writes to the deployed visit table.
CREATE TEMP TABLE field_review_visit (
  id text PRIMARY KEY,
  status text,
  "arrivedAt" timestamptz,
  "updatedBy" text,
  "validatedBy" text,
  "crewId" text,
  "companyId" text
);
CREATE TRIGGER field_review_guard BEFORE UPDATE ON field_review_visit
  FOR EACH ROW
  WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_field_review_guard();

INSERT INTO field_review_visit VALUES ('v', 'In Progress', NULL, NULL, NULL, NULL, 'field-review-test');
DO $$ BEGIN
  BEGIN
    UPDATE field_review_visit SET status = 'To Validate' WHERE id = 'v';
    RAISE EXCEPTION 'finish without arrival was accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE field_review_visit SET status = 'To Validate', "arrivedAt" = now() WHERE id = 'v';
    RAISE EXCEPTION 'arrival and finish in one write were accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
UPDATE field_review_visit SET "arrivedAt" = now() WHERE id = 'v';
UPDATE field_review_visit SET status = 'To Validate' WHERE id = 'v';

SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000001"}', true);
DO $$ BEGIN
  BEGIN
    UPDATE field_review_visit SET status = 'In Progress', "updatedBy" = '00000000-0000-0000-0000-000000000002' WHERE id = 'v';
    RAISE EXCEPTION 'another reviewer was impersonated';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE field_review_visit SET status = 'Completed', "updatedBy" = '00000000-0000-0000-0000-000000000001',
      "validatedBy" = '00000000-0000-0000-0000-000000000002' WHERE id = 'v';
    RAISE EXCEPTION 'another validator was impersonated';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
UPDATE field_review_visit SET status = 'In Progress', "updatedBy" = '00000000-0000-0000-0000-000000000001' WHERE id = 'v';
UPDATE field_review_visit SET status = 'To Validate' WHERE id = 'v';
UPDATE field_review_visit SET status = 'Completed', "updatedBy" = '00000000-0000-0000-0000-000000000001',
  "validatedBy" = '00000000-0000-0000-0000-000000000001' WHERE id = 'v';

-- A restore can load old snapshots without fabricating an arrival.
SELECT set_config('app.backup_load', 'on', true);
UPDATE field_review_visit SET status = 'In Progress', "arrivedAt" = NULL WHERE id = 'v';
UPDATE field_review_visit SET status = 'To Validate' WHERE id = 'v';
ROLLBACK;
