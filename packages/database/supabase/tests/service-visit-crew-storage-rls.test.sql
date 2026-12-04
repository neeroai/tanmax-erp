\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

-- The schema-only test database has no grants; these match authenticated's
-- normal table access so the proof exercises RLS rather than table privileges.
GRANT USAGE ON SCHEMA public, storage TO authenticated, service_role, anon;
GRANT USAGE ON SCHEMA realtime TO authenticated;
GRANT SELECT ON realtime.messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON "serviceVisit", "serviceVisitPiece", "serviceVisitEvent", storage.objects TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON "serviceVisitChecklistMark", "serviceVisitChecklistEvent" TO authenticated, service_role;

DO $proof$
DECLARE
  grp text := 'visit-rls-group-' || id();
  company_a text := 'visit-rls-a-' || id(); company_b text := 'visit-rls-b-' || id();
  customer_a text := 'visit-rls-ca-' || id(); customer_b text := 'visit-rls-cb-' || id();
  type_a text := 'visit-rls-ta-' || id(); type_b text := 'visit-rls-tb-' || id();
  group_1 text := 'visit-rls-g1-' || id(); group_2 text := 'visit-rls-g2-' || id(); group_3 text := 'visit-rls-g3-' || id();
  crew_1 text := 'visit-rls-cr1-' || id(); crew_2 text := 'visit-rls-cr2-' || id(); crew_3 text := 'visit-rls-cr3-' || id();
  visit_1 text := 'visit-rls-v1-' || id(); visit_2 text := 'visit-rls-v2-' || id(); visit_3 text := 'visit-rls-v3-' || id();
  tech_1 text := gen_random_uuid()::text; tech_2 text := gen_random_uuid()::text;
  tech_3 text := gen_random_uuid()::text; office_user text := gen_random_uuid()::text;
  path_1 text; path_2 text; path_3 text; historical_signature text; current_signature text; n int; signal_before int;
BEGIN
  INSERT INTO "companyGroup" (id,name,"createdBy") VALUES (grp,'Visit RLS','system');
  INSERT INTO company (id,name,"companyGroupId","baseCurrencyCode",timezone) VALUES
    (company_a,'Visit RLS A',grp,'USD','America/Mexico_City'),
    (company_b,'Visit RLS B',grp,'USD','America/Mexico_City');
  INSERT INTO customer (id,"readableId",name,"companyId","createdBy") VALUES
    (customer_a,'RLS-A','Customer A',company_a,'system'),(customer_b,'RLS-B','Customer B',company_b,'system');
  INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES
    (type_a,'Visit','Service',company_a,'system'),(type_b,'Visit','Service',company_b,'system');
  UPDATE "serviceVisitType" SET "completionPolicy"='{"checklist":["Inspect"],"before":0,"after":0,"general":0}' WHERE id IN (type_a,type_b);

  -- Synthetic identities need no auth.users row for these RLS checks.
  SET LOCAL session_replication_role = replica;
  INSERT INTO "user" (id,email) VALUES
    (tech_1,tech_1 || '@synthetic.invalid'),(tech_2,tech_2 || '@synthetic.invalid'),
    (tech_3,tech_3 || '@synthetic.invalid'),(office_user,office_user || '@synthetic.invalid');
  INSERT INTO "userToCompany" ("userId","companyId",role) VALUES
    (tech_1,company_a,'employee'),(tech_2,company_a,'employee'),
    (tech_3,company_b,'employee'),(office_user,company_a,'employee');
  INSERT INTO permission ("companyId","userId",module,page,level,"createdBy")
    VALUES (company_a,office_user,'Service','service.visits','View','system');
  SET LOCAL session_replication_role = origin;

  INSERT INTO "group" (id,name,"companyId") VALUES
    (group_1,'Crew one',company_a),(group_2,'Crew two',company_a),(group_3,'Crew three',company_b);
  INSERT INTO crew (id,name,"companyId","groupId","createdBy") VALUES
    (crew_1,'One',company_a,group_1,'system'),(crew_2,'Two',company_a,group_2,'system'),
    (crew_3,'Three',company_b,group_3,'system');
  INSERT INTO membership ("groupId","memberUserId") VALUES (group_1,tech_1),(group_2,tech_2),(group_3,tech_3);
  INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES
    (visit_1,type_a,customer_a,'2027-01-04','Morning',crew_1,company_a,'system'),
    (visit_2,type_a,customer_a,'2027-01-04','Morning',crew_2,company_a,'system'),
    (visit_3,type_b,customer_b,'2027-01-04','Morning',crew_3,company_b,'system');
  UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"='system' WHERE id IN (visit_1,visit_2,visit_3);
  UPDATE "serviceVisit" SET status='In Progress',"updatedBy"='system' WHERE id IN (visit_1,visit_2,visit_3);
  PERFORM service_visit_mark_checklist(company_a,visit_1,0,true,'system');
  PERFORM service_visit_mark_checklist(company_a,visit_2,0,true,'system');
  PERFORM service_visit_mark_checklist(company_b,visit_3,0,true,'system');
  INSERT INTO "serviceVisitPiece" ("companyId","serviceVisitId",label,width,height,"createdBy") VALUES
    (company_a,visit_1,'One',1,2,'system'),(company_a,visit_2,'Two',1,2,'system'),(company_b,visit_3,'Three',1,2,'system');
  INSERT INTO storage.buckets (id,name,public) VALUES (company_a,company_a,false),(company_b,company_b,false) ON CONFLICT DO NOTHING;
  path_1 := company_a || '/service-visit/' || visit_1 || '/evidence.png';
  path_2 := company_a || '/service-visit/' || visit_2 || '/evidence.png';
  path_3 := company_b || '/service-visit/' || visit_3 || '/evidence.png';
  historical_signature := company_a || '/service-visit/' || visit_1 || '/signature.png';
  current_signature := company_a || '/service-visit/' || visit_1 || '/signatures/token.png';
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_a,path_1),(company_a,path_2),(company_b,path_3),
    (company_a,historical_signature),(company_a,current_signature),(company_a,'other/document.txt');
  PERFORM realtime.send('{"probe":true}'::jsonb,'UPDATE','company:' || company_a || ':crew',true);

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech_1,'role','authenticated')::text,true);
  PERFORM set_config('request.path','/serviceVisit',true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO n FROM "serviceVisit" WHERE id IN (visit_1,visit_2,visit_3);
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=visit_1) THEN RAISE EXCEPTION 'technician visit visibility incorrect'; END IF;
  SELECT count(*) INTO n FROM "serviceVisitPiece" WHERE "serviceVisitId" IN (visit_1,visit_2,visit_3);
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM "serviceVisitPiece" WHERE "serviceVisitId"=visit_1) THEN RAISE EXCEPTION 'technician piece visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitEvent" WHERE "serviceVisitId" IN (visit_2,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitEvent" WHERE "serviceVisitId"=visit_1) THEN RAISE EXCEPTION 'technician event visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitChecklistMark" WHERE "serviceVisitId" IN (visit_2,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistMark" WHERE "serviceVisitId"=visit_1) THEN RAISE EXCEPTION 'technician checklist visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "serviceVisitId" IN (visit_2,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "serviceVisitId"=visit_1) THEN RAISE EXCEPTION 'technician checklist history visibility incorrect'; END IF;
  FOR path_3 IN SELECT unnest(ARRAY['serviceVisit','serviceVisitPiece','serviceVisitEvent']) LOOP
    PERFORM set_config('realtime.topic','company:' || company_a || ':' || path_3,true);
    IF EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'technician can read company visit broadcast: %', path_3; END IF;
  END LOOP;
  FOR path_3 IN SELECT unnest(ARRAY['serviceVisit','serviceVisitPiece','serviceVisitEvent']) LOOP
    PERFORM set_config('realtime.topic','company:' || company_a || ':' || path_3 || 'Signal',true);
    IF NOT EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) OR
       EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic() AND
         (payload->'ids' IS DISTINCT FROM 'null'::jsonb OR payload->'parents' IS DISTINCT FROM 'null'::jsonb OR
          (payload - ARRAY['id','table','op','ids','parents']) <> '{}'::jsonb)) THEN
      RAISE EXCEPTION 'visit signal missing or contains row data: %',path_3;
    END IF;
  END LOOP;
  PERFORM set_config('realtime.topic','company:' || company_b || ':serviceVisitSignal',true);
  IF EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'other company signal visible'; END IF;
  path_3 := company_b || '/service-visit/' || visit_3 || '/evidence.png';
  PERFORM set_config('realtime.topic','company:' || company_a || ':crew',true);
  IF NOT EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'unrelated realtime topic lost access'; END IF;
  BEGIN
    PERFORM service_visit_mark_checklist(company_a,visit_1,0,false,tech_1);
    RAISE EXCEPTION 'authenticated checklist RPC unexpectedly allowed';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE "serviceVisitChecklistMark" SET checked=false WHERE "serviceVisitId"=visit_1;
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'direct checklist write unexpectedly allowed'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name IN (path_1,path_2,path_3);
  IF n <> 1 OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE name=path_1) THEN RAISE EXCEPTION 'technician file visibility incorrect'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name IN (historical_signature,current_signature);
  IF n<>2 THEN RAISE EXCEPTION 'own visit signatures unavailable'; END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects WHERE bucket_id=company_a AND name='other/document.txt') THEN RAISE EXCEPTION 'unrelated company file lost access'; END IF;
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_a,'other/new.txt');
  INSERT INTO storage.objects (bucket_id,name) VALUES (company_a, company_a || '/service-visit/' || visit_1 || '/new.png');
  BEGIN
    INSERT INTO storage.objects (bucket_id,name) VALUES (company_a, company_a || '/service-visit/' || visit_2 || '/forbidden.png');
    RAISE EXCEPTION 'technician uploaded to another crew';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE storage.objects SET name=company_a || '/service-visit/' || visit_1 || '/renamed.png' WHERE name=path_1;
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'own file update refused'; END IF;
  UPDATE storage.objects SET name=company_a || '/service-visit/' || visit_2 || '/renamed.png' WHERE name=path_2;
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'technician updated another crew file'; END IF;
  PERFORM set_config('storage.allow_delete_query','true',true);
  DELETE FROM storage.objects WHERE name=path_2;
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'technician deleted another crew file'; END IF;
  DELETE FROM storage.objects WHERE name=company_a || '/service-visit/' || visit_1 || '/new.png';
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'own file delete refused'; END IF;

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech_2,'role','authenticated')::text,true);
  IF EXISTS (SELECT 1 FROM "serviceVisit" WHERE id IN (visit_1,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=visit_2) THEN RAISE EXCEPTION 'second technician visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitPiece" WHERE "serviceVisitId" IN (visit_1,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitPiece" WHERE "serviceVisitId"=visit_2) THEN RAISE EXCEPTION 'second technician piece visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitEvent" WHERE "serviceVisitId" IN (visit_1,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitEvent" WHERE "serviceVisitId"=visit_2) THEN RAISE EXCEPTION 'second technician event visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitChecklistMark" WHERE "serviceVisitId" IN (visit_1,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistMark" WHERE "serviceVisitId"=visit_2) THEN RAISE EXCEPTION 'second technician checklist visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "serviceVisitId" IN (visit_1,visit_3)) OR NOT EXISTS (SELECT 1 FROM "serviceVisitChecklistEvent" WHERE "serviceVisitId"=visit_2) THEN RAISE EXCEPTION 'second technician checklist history visibility incorrect'; END IF;
  PERFORM set_config('realtime.topic','company:' || company_a || ':serviceVisit',true);
  IF EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'second technician can read company visit broadcast'; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE name IN (path_1,path_3)) OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE name=path_2) THEN RAISE EXCEPTION 'second technician file visibility incorrect'; END IF;
  IF EXISTS (SELECT 1 FROM storage.objects WHERE name IN (historical_signature,current_signature)) THEN RAISE EXCEPTION 'another crew can read signatures'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech_3,'role','authenticated')::text,true);
  IF EXISTS (SELECT 1 FROM "serviceVisit" WHERE id IN (visit_1,visit_2)) OR NOT EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=visit_3) THEN RAISE EXCEPTION 'other company visibility incorrect'; END IF;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',office_user,'role','authenticated')::text,true);
  FOR path_3 IN SELECT unnest(ARRAY['serviceVisit','serviceVisitPiece','serviceVisitEvent']) LOOP
    PERFORM set_config('realtime.topic','company:' || company_a || ':' || path_3,true);
    IF EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'visit detail unexpectedly broadcast to office channel: %', path_3; END IF;
    PERFORM set_config('realtime.topic','company:' || company_a || ':' || path_3 || 'Signal',true);
    IF NOT EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) THEN RAISE EXCEPTION 'office lost visit signal: %', path_3; END IF;
  END LOOP;
  path_3 := company_b || '/service-visit/' || visit_3 || '/evidence.png';
  SELECT count(*) INTO n FROM "serviceVisit" WHERE id IN (visit_1,visit_2,visit_3);
  IF n<>2 THEN RAISE EXCEPTION 'office view scope incorrect'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name IN (path_2,path_3);
  IF n<>1 OR NOT EXISTS (SELECT 1 FROM storage.objects WHERE name=path_2) THEN RAISE EXCEPTION 'office file scope incorrect'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name IN (historical_signature,current_signature);
  IF n<>2 THEN RAISE EXCEPTION 'office lost signature access'; END IF;
  BEGIN
    INSERT INTO storage.objects (bucket_id,name) VALUES (company_a,company_a || '/service-visit/' || visit_2 || '/office.png');
    RAISE EXCEPTION 'view-only office user uploaded';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';

  -- Realtime authorizes once on join. Keep the previously joined signal
  -- content-free even after crew membership is revoked; a fresh RLS read must
  -- also refuse the formerly assigned visit.
  DELETE FROM membership WHERE "groupId"=group_1 AND "memberUserId"=tech_1;
  SELECT count(*) INTO signal_before FROM realtime.messages WHERE topic='company:' || company_a || ':serviceVisitSignal';
  UPDATE "serviceVisit" SET notes='synthetic change' WHERE id=visit_2 AND "companyId"=company_a;
  SELECT count(*) - signal_before INTO n FROM realtime.messages WHERE topic='company:' || company_a || ':serviceVisitSignal';
  IF n <> 1 THEN RAISE EXCEPTION 'expected one visit signal for one update, got %',n; END IF;
  RAISE NOTICE 'one visit update produces % visit signal; subscribed detail pages re-read once per debounced burst', n;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech_1,'role','authenticated')::text,true);
  PERFORM set_config('realtime.topic','company:' || company_a || ':serviceVisitSignal',true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  IF NOT EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic()) OR
     EXISTS (SELECT 1 FROM realtime.messages WHERE topic=realtime.topic() AND
       (payload->'ids' IS DISTINCT FROM 'null'::jsonb OR payload->'parents' IS DISTINCT FROM 'null'::jsonb OR
        (payload - ARRAY['id','table','op','ids','parents']) <> '{}'::jsonb)) THEN
    RAISE EXCEPTION 'post-revocation signal contains row data';
  END IF;
  IF EXISTS (SELECT 1 FROM "serviceVisit" WHERE id=visit_1) THEN RAISE EXCEPTION 'revoked crew can still read visit'; END IF;
  EXECUTE 'RESET ROLE';
  INSERT INTO membership ("groupId","memberUserId") VALUES (group_1,tech_1);

  PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
  EXECUTE 'SET LOCAL ROLE service_role';
  PERFORM service_visit_mark_checklist(company_a,visit_1,0,true,tech_1);
  BEGIN
    PERFORM service_visit_mark_checklist(company_a,visit_1,0,true,tech_2);
    RAISE EXCEPTION 'other crew actor unexpectedly allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM service_visit_mark_checklist(company_a,visit_1,0,true,tech_3);
    RAISE EXCEPTION 'other company actor unexpectedly allowed';
  EXCEPTION WHEN check_violation THEN NULL; END;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',tech_1,'role','authenticated')::text,true);
  UPDATE "serviceVisit" SET "arrivedAt"=now() WHERE id=visit_1;
  UPDATE "serviceVisit" SET status='To Validate',"updatedBy"='system' WHERE id=visit_1;
  EXECUTE 'SET LOCAL ROLE authenticated';
  BEGIN
    INSERT INTO storage.objects (bucket_id,name) VALUES (company_a,company_a || '/service-visit/' || visit_1 || '/late.png');
    RAISE EXCEPTION 'closed work accepted file';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  UPDATE storage.objects SET name=company_a || '/service-visit/' || visit_1 || '/late-update.png'
    WHERE name=company_a || '/service-visit/' || visit_1 || '/renamed.png';
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'closed work accepted file update'; END IF;
  DELETE FROM storage.objects WHERE name=company_a || '/service-visit/' || visit_1 || '/renamed.png';
  GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'closed work accepted file delete'; END IF;
  EXECUTE 'RESET ROLE';
  EXECUTE 'SET LOCAL ROLE service_role';
  SELECT count(*) INTO n FROM "serviceVisit" WHERE id IN (visit_1,visit_2,visit_3);
  IF n<>3 THEN RAISE EXCEPTION 'service role lost access'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name IN (path_2,path_3);
  IF n<>2 THEN RAISE EXCEPTION 'service role lost file access'; END IF;
  EXECUTE 'RESET ROLE';
  PERFORM set_config('request.path','/rpc/service_visit_is_crew_member',true);
  PERFORM set_config('request.jwt.claims','{"role":"anon"}',true);
  EXECUTE 'SET LOCAL ROLE anon';
  BEGIN
    PERFORM service_visit_is_crew_member(company_a,crew_1);
    RAISE EXCEPTION 'crew helper callable as RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  EXECUTE 'RESET ROLE';
END
$proof$;
ROLLBACK;
