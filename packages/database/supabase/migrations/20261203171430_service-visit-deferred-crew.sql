-- The original visit already occupies Carbon's unique crew/half-day index.
-- An exact same-slot replacement keeps that owner until authorization and
-- restores the same crew only after the original is closed.
ALTER TABLE public."serviceVisitReservation" DROP CONSTRAINT IF EXISTS "serviceVisitReservation_deferredCrew_fkey";
ALTER TABLE public."serviceVisitReservation" ADD COLUMN IF NOT EXISTS "deferredCrewId" text,
  ADD CONSTRAINT "serviceVisitReservation_deferredCrew_fkey"
    FOREIGN KEY ("deferredCrewId", "companyId") REFERENCES public.crew (id, "companyId") ON DELETE NO ACTION
    DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitReservation_deferredCrew_visit_key"
  ON public."serviceVisitReservation" ("companyId","serviceVisitId") WHERE "deferredCrewId" IS NOT NULL;

CREATE OR REPLACE FUNCTION public.service_visit_deferred_crew_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF current_setting('app.backup_load',true)='on' THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  IF NEW.status IN ('tentative','scheduled','dispatched','traveling','on_site') AND EXISTS (
    SELECT 1 FROM "serviceVisitReservation" other WHERE other."companyId"=NEW."companyId" AND other."serviceVisitId"=NEW."serviceVisitId"
      AND other.id IS DISTINCT FROM NEW.id AND other.status IN ('tentative','scheduled','dispatched','traveling','on_site')
      AND (other."deferredCrewId" IS NOT NULL OR NEW."deferredCrewId" IS NOT NULL)
  ) THEN RAISE EXCEPTION 'VISIT_DEFERRED_CREW_MULTIPLE_BOOKINGS' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND OLD."deferredCrewId" IS DISTINCT FROM NEW."deferredCrewId" THEN
    RAISE EXCEPTION 'VISIT_DEFERRED_CREW_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW."deferredCrewId" IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (NEW."companyId" IS DISTINCT FROM OLD."companyId" OR NEW."serviceVisitId" IS DISTINCT FROM OLD."serviceVisitId"
    OR NEW.integration IS DISTINCT FROM OLD.integration OR NEW."externalId" IS DISTINCT FROM OLD."externalId"
    OR NEW."replacesExternalId" IS DISTINCT FROM OLD."replacesExternalId" OR NEW."startsAt" IS DISTINCT FROM OLD."startsAt"
    OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt" OR NEW.timezone IS DISTINCT FROM OLD.timezone
    OR NEW."holdExpiresAt" IS DISTINCT FROM OLD."holdExpiresAt" OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
    OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt") THEN
    RAISE EXCEPTION 'VISIT_DEFERRED_CREW_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' AND NOT EXISTS (
    SELECT 1 FROM "serviceVisit" child JOIN "serviceVisit" parent ON parent.id=child."rescheduledFromId" AND parent."companyId"=child."companyId"
    JOIN "serviceVisitReservation" original ON original."companyId"=parent."companyId" AND original."serviceVisitId"=parent.id
    JOIN crew c ON c.id=NEW."deferredCrewId" AND c."companyId"=NEW."companyId" AND c.active
    WHERE child.id=NEW."serviceVisitId" AND child."companyId"=NEW."companyId" AND child."crewId" IS NULL AND child.status='Pending'
      AND parent.status='Scheduled' AND parent."crewId"=NEW."deferredCrewId" AND child."visitDate"=parent."visitDate" AND child.slot=parent.slot
      AND NEW.integration='legacy-citas' AND original.integration=NEW.integration AND original."externalId"=NEW."replacesExternalId"
      AND original.status IN ('scheduled','dispatched') AND NEW.status='tentative'
      AND NEW."startsAt"=original."startsAt" AND NEW."endsAt"=original."endsAt" AND NEW.timezone=original.timezone
  ) THEN RAISE EXCEPTION 'VISIT_DEFERRED_CREW_INVALID' USING ERRCODE='23514'; END IF;
  IF TG_OP='UPDATE' AND OLD.status='tentative' AND NEW.status IS DISTINCT FROM OLD.status AND NOT (
    (NEW.status='scheduled' AND EXISTS (SELECT 1 FROM "serviceVisit" v WHERE v.id=NEW."serviceVisitId"
      AND v."companyId"=NEW."companyId" AND v.status='Scheduled' AND v."crewId"=NEW."deferredCrewId"))
    OR (NEW.status='cancelled' AND EXISTS (SELECT 1 FROM "serviceVisit" v WHERE v.id=NEW."serviceVisitId"
      AND v."companyId"=NEW."companyId" AND v.status='Cancelled'))
    OR (NEW.status='expired' AND NEW."holdExpiresAt"<=clock_timestamp() AND EXISTS (SELECT 1 FROM "serviceVisit" v
      WHERE v.id=NEW."serviceVisitId" AND v."companyId"=NEW."companyId" AND v.status='Pending'))
  ) THEN RAISE EXCEPTION 'VISIT_DEFERRED_CREW_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "serviceVisitReservation_deferredCrew_guard" ON public."serviceVisitReservation";
CREATE TRIGGER "serviceVisitReservation_deferredCrew_guard"
  BEFORE INSERT OR UPDATE ON public."serviceVisitReservation" FOR EACH ROW EXECUTE FUNCTION public.service_visit_deferred_crew_guard();

CREATE OR REPLACE FUNCTION public.service_visit_activate_deferred_crew_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE desired text;
BEGIN
  IF current_setting('app.backup_load',true)='on' OR NEW."crewId" IS NOT DISTINCT FROM OLD."crewId" THEN RETURN NEW; END IF;
  PERFORM public.assert_company_access(NEW."companyId");
  SELECT b."deferredCrewId" INTO desired FROM "serviceVisitReservation" b
    WHERE b."companyId"=NEW."companyId" AND b."serviceVisitId"=NEW.id AND b."deferredCrewId" IS NOT NULL LIMIT 1;
  IF desired IS NULL THEN RETURN NEW; END IF;
  IF OLD."crewId" IS NOT NULL OR NEW."crewId" IS DISTINCT FROM desired OR NEW.status <> 'Scheduled' OR NOT EXISTS (
    SELECT 1 FROM "serviceVisit" parent JOIN "serviceVisitReservation" original ON original."companyId"=parent."companyId" AND original."serviceVisitId"=parent.id
    JOIN "serviceVisitReservation" replacement ON replacement."companyId"=original."companyId" AND replacement."replacesExternalId"=original."externalId"
    WHERE parent.id=NEW."rescheduledFromId" AND parent."companyId"=NEW."companyId" AND parent.status='Cancelled'
      AND original.status='rescheduled' AND replacement."serviceVisitId"=NEW.id AND replacement."deferredCrewId"=desired
      AND replacement.status IN ('tentative','scheduled')
  ) THEN RAISE EXCEPTION 'VISIT_DEFERRED_CREW_INVALID' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "serviceVisit_deferredCrew_guard" ON public."serviceVisit";
CREATE TRIGGER "serviceVisit_deferredCrew_guard"
  BEFORE UPDATE OF "crewId" ON public."serviceVisit" FOR EACH ROW EXECUTE FUNCTION public.service_visit_activate_deferred_crew_guard();

CREATE OR REPLACE FUNCTION public.service_visit_replace()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status public."serviceVisitStatus";
  v_crew text;
BEGIN
  PERFORM public.assert_company_access(NEW."companyId");
  SELECT status INTO v_status FROM "serviceVisit"
    WHERE id=NEW."rescheduledFromId" AND "companyId"=NEW."companyId" FOR UPDATE;
  IF v_status IN ('In Progress','To Validate','Completed') THEN
    RAISE EXCEPTION 'VISIT_REPLACED_STARTED: the visit to replace already started' USING ERRCODE='23514';
  END IF;
  UPDATE "serviceVisit" SET status='Cancelled',reason='Rescheduled',"updatedBy"=NEW."updatedBy","updatedAt"=now()
    WHERE id=NEW."rescheduledFromId" AND "companyId"=NEW."companyId" AND status IN ('Pending','Scheduled');
  SELECT b."deferredCrewId" INTO v_crew FROM "serviceVisitReservation" b
    WHERE b."companyId"=NEW."companyId" AND b."serviceVisitId"=NEW.id AND b."deferredCrewId" IS NOT NULL;
  IF v_crew IS NOT NULL THEN
    IF (SELECT count(*) FROM "serviceVisitReservation" WHERE "companyId"=NEW."companyId" AND "serviceVisitId"=NEW.id
      AND status IN ('tentative','scheduled','dispatched','traveling','on_site')) <> 1 THEN
      RAISE EXCEPTION 'VISIT_DEFERRED_CREW_MULTIPLE_BOOKINGS' USING ERRCODE='23514';
    END IF;
    UPDATE "serviceVisit" SET "crewId"=v_crew,"updatedBy"=NEW."updatedBy","updatedAt"=now()
      WHERE id=NEW.id AND "companyId"=NEW."companyId" AND status='Scheduled' AND "crewId" IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_DEFERRED_CREW_INVALID' USING ERRCODE='23514'; END IF;
  END IF;
  UPDATE "serviceVisitReservationResource" x SET "blocksCapacity"=true,"updatedBy"=NEW."updatedBy","updatedAt"=now()
    FROM "serviceVisitReservation" b WHERE b.id=x."reservationId" AND b."companyId"=x."companyId"
      AND b."companyId"=NEW."companyId" AND b."serviceVisitId"=NEW.id AND x."inheritedFromId" IS NOT NULL AND NOT x."blocksCapacity";
  RETURN NULL;
END;
$$;
