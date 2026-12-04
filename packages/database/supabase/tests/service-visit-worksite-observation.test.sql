\set ON_ERROR_STOP on
-- Run only against an empty isolated database. Everything rolls back.
BEGIN;
CREATE TABLE public."serviceVisitLegacyLocation" (id TEXT PRIMARY KEY);
\ir ../migrations/20261203150000_service-visit-legacy-worksite-observations.sql
INSERT INTO public."serviceVisitLegacyLocation" (id) VALUES ('unobserved'), ('observed');
DO $proof$ BEGIN
  BEGIN
    UPDATE public."serviceVisitLegacyLocation" SET "sourceSnapshot"='{}'::jsonb, "sourceObservedAt"=now() WHERE id='unobserved';
    RAISE EXCEPTION 'incomplete observation accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public."serviceVisitLegacyLocation" SET "sourceSnapshot"='{"name":"Site","address":{},"timezone":"UTC","active":true,"resolutionStatus":"invented"}'::jsonb, "sourceObservedAt"=now() WHERE id='unobserved';
    RAISE EXCEPTION 'unknown resolution accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    UPDATE public."serviceVisitLegacyLocation" SET "sourceSnapshot"='{"name":"Site","address":null,"timezone":"UTC","active":true,"resolutionStatus":"resolved"}'::jsonb, "sourceObservedAt"=now() WHERE id='unobserved';
    RAISE EXCEPTION 'invalid address accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  UPDATE public."serviceVisitLegacyLocation" SET "sourceSnapshot"='{"name":"Site","address":{},"timezone":"UTC","active":false,"resolutionStatus":"archived"}'::jsonb, "sourceObservedAt"=now() WHERE id='observed';
END $proof$;
ROLLBACK;
