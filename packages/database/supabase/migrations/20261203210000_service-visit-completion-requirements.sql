-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Generic, company-specific visit type configuration. Existing companies have
-- no new requirements until their own configuration is reconciled.
CREATE OR REPLACE FUNCTION public.service_visit_valid_completion_policy(p_policy jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE item jsonb; category text;
BEGIN
  IF jsonb_typeof(p_policy) IS DISTINCT FROM 'object' OR jsonb_typeof(p_policy->'checklist') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_policy->'checklist') > 30 THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_policy->'checklist') LOOP
    IF jsonb_typeof(item) IS DISTINCT FROM 'string' OR length(btrim(item #>> '{}')) NOT BETWEEN 1 AND 300 THEN
      RETURN false;
    END IF;
  END LOOP;
  FOREACH category IN ARRAY ARRAY['before','after','general'] LOOP
    IF jsonb_typeof(p_policy->category) IS DISTINCT FROM 'number'
       OR (p_policy->>category) !~ '^(0|[1-9][0-9]?)$'
       OR (p_policy->>category)::integer > 20 THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
EXCEPTION WHEN OTHERS THEN RETURN false;
END;
$$;

ALTER TABLE "serviceVisitType" ADD COLUMN IF NOT EXISTS "completionPolicy" jsonb NOT NULL
  DEFAULT '{"checklist":[],"before":0,"after":0,"general":0}'::jsonb
  CHECK (service_visit_valid_completion_policy("completionPolicy"));
ALTER TABLE "serviceVisit" ADD COLUMN IF NOT EXISTS "completionPolicy" jsonb NOT NULL
  DEFAULT '{"checklist":[],"before":0,"after":0,"general":0}'::jsonb
  CHECK (service_visit_valid_completion_policy("completionPolicy"));

CREATE TABLE IF NOT EXISTS "serviceVisitChecklistMark" (
  id text NOT NULL DEFAULT id('vcm'),
  "companyId" text NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  "serviceVisitId" text NOT NULL,
  position integer NOT NULL CHECK (position BETWEEN 0 AND 29),
  checked boolean NOT NULL DEFAULT false,
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedBy" text REFERENCES "user"(id) ON DELETE NO ACTION,
  "updatedAt" timestamptz,
  PRIMARY KEY (id,"companyId"),
  UNIQUE ("serviceVisitId","companyId",position),
  FOREIGN KEY ("serviceVisitId","companyId") REFERENCES "serviceVisit"(id,"companyId") ON DELETE CASCADE
);
ALTER TABLE "serviceVisitChecklistMark" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "serviceVisitChecklistMark_companyId_idx" ON "serviceVisitChecklistMark" ("companyId");

CREATE TABLE IF NOT EXISTS "serviceVisitChecklistEvent" (
  id text NOT NULL DEFAULT id('vce'),
  "companyId" text NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  "serviceVisitId" text NOT NULL,
  sequence integer NOT NULL CHECK (sequence > 0),
  position integer NOT NULL CHECK (position BETWEEN 0 AND 29),
  "previousValue" boolean,
  "newValue" boolean NOT NULL,
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id,"companyId"),
  UNIQUE ("serviceVisitId","companyId",sequence),
  FOREIGN KEY ("serviceVisitId","companyId") REFERENCES "serviceVisit"(id,"companyId") ON DELETE CASCADE
);
ALTER TABLE "serviceVisitChecklistEvent" ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS "serviceVisitChecklistEvent_companyId_idx" ON "serviceVisitChecklistEvent" ("companyId");

CREATE OR REPLACE FUNCTION public.service_visit_checklist_event_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP='INSERT' AND pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  IF TG_OP='DELETE' AND NOT EXISTS (SELECT 1 FROM "serviceVisit" v
      WHERE v.id=OLD."serviceVisitId" AND v."companyId"=OLD."companyId") THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'VISIT_LOG_IMMUTABLE: checklist events cannot be changed' USING ERRCODE='23514';
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_checklist_log()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE next_sequence integer;
BEGIN
  IF TG_OP='UPDATE' AND NEW.checked IS NOT DISTINCT FROM OLD.checked THEN RETURN NEW; END IF;
  -- The mark guard already holds the parent visit row until commit, making
  -- this sequence deterministic across all checklist writers for the visit.
  SELECT COALESCE(max(sequence),0)+1 INTO next_sequence FROM "serviceVisitChecklistEvent"
    WHERE "companyId"=NEW."companyId" AND "serviceVisitId"=NEW."serviceVisitId";
  INSERT INTO "serviceVisitChecklistEvent" ("companyId","serviceVisitId",sequence,position,"previousValue","newValue","createdBy")
    VALUES (NEW."companyId",NEW."serviceVisitId",next_sequence,NEW.position,
      CASE WHEN TG_OP='INSERT' THEN NULL ELSE OLD.checked END,NEW.checked,COALESCE(NEW."updatedBy",NEW."createdBy"));
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_completion_policy_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW."visitTypeId" IS DISTINCT FROM OLD."visitTypeId"
     AND EXISTS (SELECT 1 FROM "serviceVisitChecklistMark" m
       WHERE m."companyId"=OLD."companyId" AND m."serviceVisitId"=OLD.id) THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist already started' USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."visitTypeId" IS DISTINCT FROM OLD."visitTypeId" THEN
    SELECT t."completionPolicy" INTO NEW."completionPolicy" FROM "serviceVisitType" t
      WHERE t.id=NEW."visitTypeId" AND t."companyId"=NEW."companyId";
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_TRANSITION: visit type unavailable' USING ERRCODE='23514'; END IF;
  ELSIF NEW."completionPolicy" IS DISTINCT FROM OLD."completionPolicy" THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the completion policy is a snapshot' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_checklist_mark_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE target "serviceVisitChecklistMark"%ROWTYPE; visit "serviceVisit"%ROWTYPE; actor text;
BEGIN
  target := CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  IF TG_OP='UPDATE' AND (NEW."serviceVisitId",NEW."companyId",NEW.position)
     IS DISTINCT FROM (OLD."serviceVisitId",OLD."companyId",OLD.position) THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist marks cannot be reassigned' USING ERRCODE='23514';
  END IF;
  IF TG_OP='UPDATE' AND NEW."createdBy" IS DISTINCT FROM OLD."createdBy" THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist attribution is immutable' USING ERRCODE='23514';
  END IF;
  SELECT * INTO visit FROM "serviceVisit" WHERE id=target."serviceVisitId" AND "companyId"=target."companyId" FOR UPDATE;
  IF NOT FOUND AND TG_OP='DELETE' THEN RETURN OLD; END IF;
  IF TG_OP='DELETE' OR NOT FOUND OR visit.status <> 'In Progress'
     OR target.position >= jsonb_array_length(visit."completionPolicy"->'checklist') THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist item is unavailable' USING ERRCODE='23514';
  END IF;
  actor := COALESCE(NEW."updatedBy",NEW."createdBy");
  IF auth.role()='authenticated' AND auth.uid()::text IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist actor does not match session' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || visit."companyId",0));
  IF actor <> 'system' AND NOT EXISTS (
    SELECT 1 FROM "userToCompany" u WHERE u."companyId"=visit."companyId" AND u."userId"=actor AND u.role='employee'
      AND (util.access_level(actor,NULL,visit."companyId",'service.visits') >= 'Edit'::"permissionLevel"
        OR (EXISTS (SELECT 1 FROM crew c WHERE c.id=visit."crewId" AND c."companyId"=visit."companyId" AND c.active)
          AND actor IN (SELECT public.service_visit_crew_member_ids(visit."companyId", visit."crewId"))))
  ) THEN RAISE EXCEPTION 'VISIT_TRANSITION: checklist actor is not assigned' USING ERRCODE='23514'; END IF;
  RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
END;
$$;

-- Only trusted service operations may supply an actor. The row trigger
-- rechecks their membership and the visit state under the visit lock.
CREATE OR REPLACE FUNCTION public.service_visit_mark_checklist(
  p_company_id text, p_visit_id text, p_position integer, p_checked boolean, p_actor text
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_company_access(p_company_id);
  IF current_setting('role',true) IN ('anon','authenticated') THEN
    RAISE EXCEPTION 'service operation required' USING ERRCODE='42501';
  END IF;
  IF p_actor IS NULL OR p_checked IS NULL THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: checklist actor and value required' USING ERRCODE='23514';
  END IF;
  INSERT INTO "serviceVisitChecklistMark" ("companyId","serviceVisitId",position,checked,"createdBy")
    VALUES (p_company_id,p_visit_id,p_position,p_checked,p_actor)
    ON CONFLICT ("serviceVisitId","companyId",position) DO UPDATE
      SET checked=EXCLUDED.checked,"updatedBy"=p_actor,"updatedAt"=now();
  IF to_regprocedure('realtime.send(jsonb,text,text,boolean)') IS NOT NULL THEN
    PERFORM realtime.send('{"table":"serviceVisit","op":"UPDATE","ids":null,"parents":null}'::jsonb,
      'UPDATE', 'company:' || p_company_id || ':serviceVisitSignal', true);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_completion_requirements_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE checked_count integer; before_count integer; after_count integer; general_count integer; prefix text;
BEGIN
  IF NOT ((OLD.status='In Progress' AND NEW.status='To Validate') OR
    (OLD.status='To Validate' AND NEW.status='Completed')) THEN RETURN NEW; END IF;
  SELECT count(*) INTO checked_count FROM "serviceVisitChecklistMark" m
    WHERE m."companyId"=NEW."companyId" AND m."serviceVisitId"=NEW.id AND m.checked;
  prefix := NEW."companyId" || '/service-visit/' || NEW.id || '/evidence/';
  SELECT count(*) FILTER (WHERE starts_with(o.name,prefix || 'before/')),
         count(*) FILTER (WHERE starts_with(o.name,prefix || 'after/')),
         count(*) FILTER (WHERE starts_with(o.name,prefix || 'general/'))
    INTO before_count,after_count,general_count FROM storage.objects o
    WHERE o.bucket_id=NEW."companyId" AND starts_with(o.name,prefix)
      AND lower(COALESCE(o.metadata->>'mimetype','')) LIKE 'image/%';
  IF checked_count < jsonb_array_length(NEW."completionPolicy"->'checklist')
     OR before_count < (NEW."completionPolicy"->>'before')::integer
     OR after_count < (NEW."completionPolicy"->>'after')::integer
     OR general_count < (NEW."completionPolicy"->>'general')::integer THEN
    RAISE EXCEPTION 'VISIT_REQUIREMENTS_PENDING: complete the checklist and required photos' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_11_completion_policy_snapshot" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_11_completion_policy_snapshot" BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_completion_policy_snapshot();
DROP TRIGGER IF EXISTS "serviceVisit_completion_requirements_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_completion_requirements_guard" BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_completion_requirements_guard();
DROP TRIGGER IF EXISTS "serviceVisitChecklistMark_guard" ON "serviceVisitChecklistMark";
CREATE TRIGGER "serviceVisitChecklistMark_guard" BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitChecklistMark"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_checklist_mark_guard();
DROP TRIGGER IF EXISTS "serviceVisitChecklistMark_log" ON "serviceVisitChecklistMark";
CREATE TRIGGER "serviceVisitChecklistMark_log" AFTER INSERT OR UPDATE ON "serviceVisitChecklistMark"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_checklist_log();
DROP TRIGGER IF EXISTS "serviceVisitChecklistEvent_guard" ON "serviceVisitChecklistEvent";
CREATE TRIGGER "serviceVisitChecklistEvent_guard" BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitChecklistEvent"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_checklist_event_guard();
