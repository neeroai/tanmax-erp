\set ON_ERROR_STOP on
-- Run only against an empty isolated database. Everything rolls back.
BEGIN;
CREATE SEQUENCE public.fixture_id;
CREATE FUNCTION public.id(prefix TEXT) RETURNS TEXT LANGUAGE sql VOLATILE AS $$
  SELECT prefix || nextval('public.fixture_id')::text
$$;
CREATE TABLE public."user" (id TEXT PRIMARY KEY);
CREATE TABLE public.company (id TEXT PRIMARY KEY);
CREATE TABLE public.customer (id TEXT NOT NULL, "companyId" TEXT NOT NULL, PRIMARY KEY (id, "companyId"));
CREATE TABLE public."customerLocation" (id TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL);
CREATE TABLE public."serviceVisitRequest" (id TEXT NOT NULL, "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL, PRIMARY KEY (id, "companyId"));
CREATE TABLE public."serviceVisitLegacyLocation" (
  id TEXT NOT NULL, "companyId" TEXT NOT NULL, "customerId" TEXT NOT NULL,
  "customerLocationId" TEXT NOT NULL, "externalId" UUID NOT NULL,
  PRIMARY KEY (id, "companyId")
);
\ir ../migrations/20261203143000_service-visit-legacy-draft-worksites.sql

INSERT INTO public."user" VALUES ('system');
INSERT INTO public.company VALUES ('a'), ('b');
INSERT INTO public.customer VALUES ('a1', 'a'), ('a2', 'a'), ('b1', 'b');
INSERT INTO public."customerLocation" VALUES ('loc-a1', 'a', 'a1'), ('loc-a2', 'a', 'a2'), ('loc-b1', 'b', 'b1');
INSERT INTO public."serviceVisitRequest" VALUES ('req-a1', 'a', 'a1'), ('req-a1-second', 'a', 'a1'), ('req-a2', 'a', 'a2'), ('req-b1', 'b', 'b1');
INSERT INTO public."serviceVisitLegacyLocation" VALUES
  ('mapped-a1', 'a', 'a1', 'loc-a1', '10000000-0000-4000-8000-000000000001'),
  ('mapped-a2', 'a', 'a2', 'loc-a2', '10000000-0000-4000-8000-000000000002'),
  ('mapped-b1', 'b', 'b1', 'loc-b1', '10000000-0000-4000-8000-000000000003'),
  -- Simulates an existing mapping whose target points to a different customer.
  ('mapped-invalid', 'a', 'a1', 'loc-a2', '10000000-0000-4000-8000-000000000004');

DO $proof$
DECLARE draft TEXT; unresolved TEXT; external UUID; got UUID; n INTEGER;
BEGIN
  INSERT INTO public."serviceVisitLegacyDraftWorksite" ("companyId", "customerId", "externalId", "origin", snapshot, "createdBy")
    VALUES ('a', 'a1', '20000000-0000-4000-8000-000000000001', 'legacy', '{"name":"Historic draft"}', 'system')
    RETURNING id, "externalId" INTO draft, external;
  INSERT INTO public."serviceVisitLegacyRequestWorksite" ("companyId", "customerId", "requestId", "draftWorksiteId", "createdBy")
    VALUES ('a', 'a1', 'req-a1', draft, 'system');
  INSERT INTO public."serviceVisitLegacyRequestWorksite" ("companyId", "customerId", "requestId", "draftWorksiteId", "createdBy")
    VALUES ('a', 'a1', 'req-a1-second', draft, 'system');
  INSERT INTO public."serviceVisitLegacyWorksiteResolution" ("companyId", "customerId", "draftWorksiteId", "legacyLocationId", "customerLocationId", "createdBy")
    VALUES ('a', 'a1', draft, 'mapped-a1', 'loc-a1', 'system');
  SELECT "externalId" INTO got FROM public."serviceVisitLegacyDraftWorksite" WHERE id=draft AND "companyId"='a';
  IF got <> external THEN RAISE EXCEPTION 'draft identity changed when resolved'; END IF;
  INSERT INTO public."serviceVisitLegacyDraftWorksite" ("companyId", "customerId", "externalId", "origin", snapshot, "createdBy")
    VALUES ('a', 'a1', gen_random_uuid(), 'carbon', '{"name":"New draft"}', 'system') RETURNING id INTO unresolved;

  BEGIN
    INSERT INTO public."serviceVisitLegacyDraftWorksite" ("companyId", "customerId", "externalId", "origin", snapshot, "createdBy")
      VALUES ('a', 'a1', '10000000-0000-4000-8000-000000000001', 'legacy', '{"name":"Collision"}', 'system');
    RAISE EXCEPTION 'draft collided with resolved UUID';
  EXCEPTION WHEN unique_violation THEN IF SQLERRM <> 'VISIT_WORKSITE_UUID_CONFLICT' THEN RAISE; END IF; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyLocation" VALUES ('mapped-conflict', 'a', 'a1', 'loc-a1', external);
    RAISE EXCEPTION 'resolved UUID collided with draft';
  EXCEPTION WHEN unique_violation THEN IF SQLERRM <> 'VISIT_WORKSITE_UUID_CONFLICT' THEN RAISE; END IF; END;
  BEGIN
    UPDATE public."serviceVisitLegacyLocation" SET "externalId"=external WHERE id='mapped-a1' AND "companyId"='a';
    RAISE EXCEPTION 'mapping update collided with draft';
  EXCEPTION WHEN unique_violation THEN IF SQLERRM <> 'VISIT_WORKSITE_UUID_CONFLICT' THEN RAISE; END IF; END;

  BEGIN
    INSERT INTO public."serviceVisitLegacyDraftWorksite" ("companyId", "customerId", "externalId", "origin", snapshot, "createdBy")
      VALUES ('a', 'a2', external, 'legacy', '{"name":"Duplicate"}', 'system');
    RAISE EXCEPTION 'duplicate UUID accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyDraftWorksite" ("companyId", "customerId", "externalId", "origin", snapshot, "createdBy")
      VALUES ('a', 'a1', gen_random_uuid(), 'carbon', '{}'::jsonb, 'system');
    RAISE EXCEPTION 'empty draft accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyRequestWorksite" ("companyId", "customerId", "requestId", "draftWorksiteId", "createdBy")
      VALUES ('a', 'a2', 'req-a2', draft, 'system');
    RAISE EXCEPTION 'cross-customer draft link accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyRequestWorksite" ("companyId", "customerId", "requestId", "draftWorksiteId", "createdBy")
      VALUES ('b', 'b1', 'req-b1', draft, 'system');
    RAISE EXCEPTION 'cross-company draft link accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyWorksiteResolution" ("companyId", "customerId", "draftWorksiteId", "legacyLocationId", "customerLocationId", "createdBy")
      VALUES ('a', 'a1', unresolved, 'mapped-invalid', 'loc-a2', 'system');
    RAISE EXCEPTION 'cross-customer target accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO public."serviceVisitLegacyWorksiteResolution" ("companyId", "customerId", "draftWorksiteId", "legacyLocationId", "customerLocationId", "createdBy")
      VALUES ('a', 'a1', draft, 'mapped-a1', 'loc-a1', 'system');
    RAISE EXCEPTION 'second resolution accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    UPDATE public."serviceVisitLegacyDraftWorksite" SET snapshot='{"name":"Changed"}' WHERE id=draft AND "companyId"='a';
    RAISE EXCEPTION 'history update accepted';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'VISIT_WORKSITE_HISTORY_IMMUTABLE' THEN RAISE; END IF; END;
  BEGIN
    DELETE FROM public."serviceVisitLegacyWorksiteResolution" WHERE "draftWorksiteId"=draft AND "companyId"='a';
    RAISE EXCEPTION 'resolution deletion accepted';
  EXCEPTION WHEN check_violation THEN IF SQLERRM <> 'VISIT_WORKSITE_HISTORY_IMMUTABLE' THEN RAISE; END IF; END;
  SELECT count(*) INTO n FROM public."serviceVisitLegacyRequestWorksite" WHERE "requestId"='req-a1' AND "draftWorksiteId"=draft;
  IF n <> 1 THEN RAISE EXCEPTION 'original request link lost'; END IF;
  SELECT count(*) INTO n FROM public."serviceVisitLegacyRequestWorksite" w
    JOIN public."serviceVisitLegacyWorksiteResolution" r ON r."draftWorksiteId"=w."draftWorksiteId" AND r."companyId"=w."companyId"
    WHERE w."requestId" IN ('req-a1','req-a1-second') AND r."customerLocationId"='loc-a1';
  IF n <> 2 THEN RAISE EXCEPTION 'requests do not share the original resolution'; END IF;
END
$proof$;

-- Simulate PostgREST table grants: RLS has no authenticated policy.
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT ON public."serviceVisitLegacyDraftWorksite", public."serviceVisitLegacyRequestWorksite", public."serviceVisitLegacyWorksiteResolution" TO authenticated, service_role;
SET LOCAL ROLE authenticated;
DO $proof$ BEGIN
  IF EXISTS (SELECT 1 FROM public."serviceVisitLegacyDraftWorksite") OR EXISTS (SELECT 1 FROM public."serviceVisitLegacyRequestWorksite") OR EXISTS (SELECT 1 FROM public."serviceVisitLegacyWorksiteResolution") THEN
    RAISE EXCEPTION 'authenticated user can read bridge identities';
  END IF;
END $proof$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $proof$ BEGIN
  IF (SELECT count(*) FROM public."serviceVisitLegacyDraftWorksite") <> 2 THEN RAISE EXCEPTION 'service role cannot read identity'; END IF;
END $proof$;
RESET ROLE;
SAVEPOINT before_restore;
SET LOCAL app.backup_load = 'on';
DELETE FROM public."serviceVisitLegacyWorksiteResolution" WHERE "companyId"='a';
DELETE FROM public."serviceVisitLegacyRequestWorksite" WHERE "companyId"='a';
DELETE FROM public."serviceVisitLegacyDraftWorksite" WHERE "companyId"='a';
ROLLBACK TO SAVEPOINT before_restore;
DELETE FROM public.company WHERE id='a';
DO $proof$ BEGIN
  IF EXISTS (SELECT 1 FROM public."serviceVisitLegacyDraftWorksite" WHERE "companyId"='a') OR
     EXISTS (SELECT 1 FROM public."serviceVisitLegacyRequestWorksite" WHERE "companyId"='a') OR
     EXISTS (SELECT 1 FROM public."serviceVisitLegacyWorksiteResolution" WHERE "companyId"='a') THEN
    RAISE EXCEPTION 'company purge left worksite bridge history';
  END IF;
END $proof$;
ROLLBACK;
