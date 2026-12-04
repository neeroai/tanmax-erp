-- A replacement may reuse an exact resource interval already held by its
-- original reservation. The original remains the only capacity owner until
-- the replacement is approved; then ownership transfers in one transaction.
ALTER TABLE public."serviceVisitReservationResource" DROP CONSTRAINT IF EXISTS "serviceVisitReservationResource_inherited_fkey";
ALTER TABLE public."serviceVisitReservationResource" DROP CONSTRAINT IF EXISTS "serviceVisitReservationResource_inherited_not_self";
ALTER TABLE public."serviceVisitReservationResource"
  ADD COLUMN IF NOT EXISTS "inheritedFromId" text,
  ADD CONSTRAINT "serviceVisitReservationResource_inherited_fkey"
    FOREIGN KEY ("inheritedFromId", "companyId") REFERENCES public."serviceVisitReservationResource" (id, "companyId") ON DELETE NO ACTION
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT "serviceVisitReservationResource_inherited_not_self"
    CHECK ("inheritedFromId" IS NULL OR "inheritedFromId" <> id);

CREATE INDEX IF NOT EXISTS "serviceVisitReservationResource_inherited_idx"
  ON public."serviceVisitReservationResource" ("inheritedFromId", "companyId") WHERE "inheritedFromId" IS NOT NULL;

CREATE OR REPLACE FUNCTION public.service_visit_inherited_resource_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE old_booking_status text; old_visit_status public."serviceVisitStatus";
BEGIN
  IF current_setting('app.backup_load',true)='on' THEN RETURN COALESCE(NEW,OLD); END IF;
  PERFORM public.assert_company_access(COALESCE(NEW."companyId",OLD."companyId"));
  IF TG_OP IN ('UPDATE','DELETE') AND EXISTS (SELECT 1 FROM company WHERE id=OLD."companyId") AND EXISTS (
    SELECT 1 FROM "serviceVisitReservationResource" child
    JOIN "serviceVisitReservation" b ON b.id=child."reservationId" AND b."companyId"=child."companyId"
    JOIN "serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
    WHERE child."companyId"=OLD."companyId" AND child."inheritedFromId"=OLD.id
      AND b.status='tentative' AND v.status='Pending'
  ) THEN
    SELECT b.status,v.status INTO old_booking_status,old_visit_status
      FROM "serviceVisitReservation" b JOIN "serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
      WHERE b."companyId"=OLD."companyId" AND b.id=OLD."reservationId";
    IF TG_OP='DELETE' OR old_booking_status IS DISTINCT FROM 'rescheduled' OR old_visit_status IS DISTINCT FROM 'Cancelled'
      OR NEW."resourceId" IS DISTINCT FROM OLD."resourceId" OR NEW."startsAt" IS DISTINCT FROM OLD."startsAt"
      OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt" OR NEW."reservationId" IS DISTINCT FROM OLD."reservationId"
      OR NEW."blocksCapacity" THEN
      RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_IN_USE' USING ERRCODE='23514';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN
    IF OLD."inheritedFromId" IS NOT NULL AND EXISTS (
      SELECT 1 FROM "serviceVisitReservation" b JOIN "serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
      JOIN company c ON c.id=b."companyId" WHERE b.id=OLD."reservationId" AND b."companyId"=OLD."companyId"
        AND b.status='tentative' AND v.status='Pending'
    ) THEN RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_IMMUTABLE' USING ERRCODE='23514'; END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD."inheritedFromId" IS DISTINCT FROM NEW."inheritedFromId" THEN
    RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF NEW."inheritedFromId" IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND (NEW.id IS DISTINCT FROM OLD.id OR NEW."companyId" IS DISTINCT FROM OLD."companyId"
    OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
    OR NEW."reservationId" IS DISTINCT FROM OLD."reservationId" OR NEW."resourceId" IS DISTINCT FROM OLD."resourceId"
    OR NEW."startsAt" IS DISTINCT FROM OLD."startsAt" OR NEW."endsAt" IS DISTINCT FROM OLD."endsAt"
    OR NEW."isPrimary" IS DISTINCT FROM OLD."isPrimary" OR NEW."assignmentRole" IS DISTINCT FROM OLD."assignmentRole"
    OR NEW."externalAssignmentId" IS DISTINCT FROM OLD."externalAssignmentId") THEN
    RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_IMMUTABLE' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    IF NEW."blocksCapacity" OR NOT EXISTS (
      SELECT 1 FROM "serviceVisitReservationResource" source
      JOIN "serviceVisitReservation" original ON original.id=source."reservationId" AND original."companyId"=source."companyId"
      JOIN "serviceVisitReservation" replacement ON replacement.id=NEW."reservationId" AND replacement."companyId"=NEW."companyId"
      JOIN "serviceVisit" child ON child.id=replacement."serviceVisitId" AND child."companyId"=replacement."companyId"
      JOIN "serviceVisit" parent ON parent.id=original."serviceVisitId" AND parent."companyId"=original."companyId"
      WHERE source.id=NEW."inheritedFromId" AND source."companyId"=NEW."companyId" AND source."resourceId"=NEW."resourceId"
        AND source."startsAt"=NEW."startsAt" AND source."endsAt"=NEW."endsAt" AND source."blocksCapacity"
        AND original.integration='legacy-citas' AND replacement.integration=original.integration
        AND replacement."replacesExternalId"=original."externalId" AND child."rescheduledFromId"=parent.id
        AND child."customerId"=parent."customerId" AND child.status='Pending' AND parent.status='Scheduled'
        AND replacement.status='tentative' AND original.status IN ('scheduled','dispatched')
    ) THEN RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_INVALID' USING ERRCODE='23514'; END IF;
  ELSIF NEW."blocksCapacity" IS DISTINCT FROM OLD."blocksCapacity" THEN
    IF NOT NEW."blocksCapacity" AND NOT EXISTS (
      SELECT 1 FROM "serviceVisitReservation" b JOIN "serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
      WHERE b.id=NEW."reservationId" AND b."companyId"=NEW."companyId"
        AND b.status IN ('rescheduled','cancelled','no_show','expired','completed') AND v.status IN ('Cancelled','Not Done','Completed')
    ) THEN RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_INVALID' USING ERRCODE='23514'; END IF;
    IF NEW."blocksCapacity" AND NOT EXISTS (
      SELECT 1 FROM "serviceVisitReservationResource" source
      JOIN "serviceVisitReservation" original ON original.id=source."reservationId" AND original."companyId"=source."companyId"
      JOIN "serviceVisitReservation" replacement ON replacement.id=NEW."reservationId" AND replacement."companyId"=NEW."companyId"
      JOIN "serviceVisit" child ON child.id=replacement."serviceVisitId" AND child."companyId"=replacement."companyId"
      JOIN "serviceVisit" parent ON parent.id=original."serviceVisitId" AND parent."companyId"=original."companyId"
      WHERE source.id=NEW."inheritedFromId" AND source."companyId"=NEW."companyId" AND NOT source."blocksCapacity"
        AND original.status='rescheduled' AND parent.status='Cancelled' AND child.status='Scheduled'
        AND replacement.status IN ('tentative','scheduled') AND child."rescheduledFromId"=parent.id
    ) THEN RAISE EXCEPTION 'VISIT_INHERITED_RESOURCE_INVALID' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitReservationResource_inherited_guard" ON public."serviceVisitReservationResource";
CREATE TRIGGER "serviceVisitReservationResource_inherited_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON public."serviceVisitReservationResource" FOR EACH ROW
  EXECUTE FUNCTION public.service_visit_inherited_resource_guard();

-- Extend Carbon's existing replacement operation, without changing its
-- ordering: close the source first, then transfer any shared capacity.
CREATE OR REPLACE FUNCTION public.service_visit_replace()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_status public."serviceVisitStatus";
BEGIN
  PERFORM public.assert_company_access(NEW."companyId");
  SELECT status INTO v_status FROM "serviceVisit"
    WHERE id=NEW."rescheduledFromId" AND "companyId"=NEW."companyId" FOR UPDATE;
  IF v_status IN ('In Progress','To Validate','Completed') THEN
    RAISE EXCEPTION 'VISIT_REPLACED_STARTED: the visit to replace already started' USING ERRCODE='23514';
  END IF;
  UPDATE "serviceVisit" SET status='Cancelled',reason='Rescheduled',"updatedBy"=NEW."updatedBy","updatedAt"=now()
    WHERE id=NEW."rescheduledFromId" AND "companyId"=NEW."companyId" AND status IN ('Pending','Scheduled');
  UPDATE "serviceVisitReservationResource" x SET "blocksCapacity"=true,"updatedBy"=NEW."updatedBy","updatedAt"=now()
    FROM "serviceVisitReservation" b WHERE b.id=x."reservationId" AND b."companyId"=x."companyId"
      AND b."companyId"=NEW."companyId" AND b."serviceVisitId"=NEW.id AND x."inheritedFromId" IS NOT NULL AND NOT x."blocksCapacity";
  RETURN NULL;
END;
$$;
