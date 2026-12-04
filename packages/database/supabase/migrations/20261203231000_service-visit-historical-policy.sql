-- Imported appointments cannot rely on empty defaults as historical evidence.
-- No application writer for this reconciliation exists yet; until one verifies
-- the source, policy and evidence, imported visits remain blocked at report.
ALTER TABLE "serviceVisitLegacyAppointment" ADD COLUMN IF NOT EXISTS provenance text NOT NULL DEFAULT 'unverified'
  CHECK (provenance IN ('unverified','legacy-import','carbon-compatibility'));
-- Only the exact shape written by Carbon's converted-request operation is
-- classified automatically; a UUID or an absent reservation proves nothing.
UPDATE "serviceVisitLegacyAppointment" a SET provenance='carbon-compatibility'
  WHERE provenance='unverified' AND a."legacySnapshot" ?& ARRAY['requiredDate','title','instructions','destination']
    AND NOT (a."legacySnapshot" ? 'empresa_id')
    AND EXISTS (SELECT 1 FROM "serviceVisitRequest" q WHERE q."companyId"=a."companyId"
      AND q."resultVisitId"=a."serviceVisitId" AND q.status='converted')
    AND NOT EXISTS (SELECT 1 FROM "serviceVisitReservation" r WHERE r."companyId"=a."companyId"
      AND r."serviceVisitId"=a."serviceVisitId" AND r."sourceSnapshot" IS NOT NULL);

CREATE OR REPLACE FUNCTION public.service_visit_appointment_provenance_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target_status "serviceVisitStatus";
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD.provenance <> 'carbon-compatibility' AND EXISTS (SELECT 1 FROM "serviceVisit" v
      WHERE v.id=OLD."serviceVisitId" AND v."companyId"=OLD."companyId") THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: appointment provenance is immutable' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND (NEW.provenance,NEW."legacySnapshot",NEW."serviceVisitId",NEW."companyId",NEW."externalId")
    IS DISTINCT FROM (OLD.provenance,OLD."legacySnapshot",OLD."serviceVisitId",OLD."companyId",OLD."externalId") THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: appointment provenance is immutable' USING ERRCODE='23514';
  END IF;
  IF TG_OP='INSERT' THEN
    SELECT status INTO target_status FROM "serviceVisit" WHERE id=NEW."serviceVisitId" AND "companyId"=NEW."companyId" FOR UPDATE;
    IF target_status IS NULL OR (NEW.provenance <> 'carbon-compatibility' AND target_status NOT IN ('Pending','Scheduled')) THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: appointment provenance must be bound before field work' USING ERRCODE='23514';
    END IF;
    IF NEW.provenance='carbon-compatibility' AND NOT (
      NEW."legacySnapshot" ?& ARRAY['requiredDate','title','instructions','destination']
      AND NOT (NEW."legacySnapshot" ? 'empresa_id') AND EXISTS (
        SELECT 1 FROM "serviceVisitRequest" q WHERE q."companyId"=NEW."companyId"
          AND q."resultVisitId"=NEW."serviceVisitId" AND q.status='converted'
      )
    ) THEN RAISE EXCEPTION 'VISIT_TRANSITION: compatibility provenance requires a converted request' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS "serviceVisitLegacyAppointment_provenance_guard" ON "serviceVisitLegacyAppointment";
CREATE TRIGGER "serviceVisitLegacyAppointment_provenance_guard" BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitLegacyAppointment"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_appointment_provenance_guard();

CREATE TABLE IF NOT EXISTS "serviceVisitHistoricalPolicyReconciliation" (
  "companyId" text NOT NULL REFERENCES company(id) ON DELETE CASCADE,
  "reservationId" text NOT NULL,
  "serviceVisitId" text NOT NULL,
  "sourceSnapshot" jsonb NOT NULL CHECK (jsonb_typeof("sourceSnapshot")='object'),
  "completionPolicy" jsonb NOT NULL CHECK (service_visit_valid_completion_policy("completionPolicy")),
  "requiresSignature" boolean NOT NULL,
  "evidence" jsonb NOT NULL CHECK (jsonb_typeof("evidence")='object'),
  "createdBy" text NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("companyId","reservationId"),
  FOREIGN KEY ("reservationId","companyId") REFERENCES "serviceVisitReservation"(id,"companyId") ON DELETE RESTRICT,
  FOREIGN KEY ("serviceVisitId","companyId") REFERENCES "serviceVisit"(id,"companyId") ON DELETE RESTRICT
);
ALTER TABLE "serviceVisitHistoricalPolicyReconciliation" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.service_visit_historical_reconciliation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  RAISE EXCEPTION 'VISIT_HISTORICAL_POLICY_PENDING: verified reconciliation writer is not implemented' USING ERRCODE='23514';
END;
$$;
DROP TRIGGER IF EXISTS "serviceVisitHistoricalPolicyReconciliation_guard" ON "serviceVisitHistoricalPolicyReconciliation";
CREATE TRIGGER "serviceVisitHistoricalPolicyReconciliation_guard" BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitHistoricalPolicyReconciliation"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_historical_reconciliation_guard();

CREATE OR REPLACE FUNCTION public.service_visit_historical_policy_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NOT ((OLD.status='In Progress' AND NEW.status='To Validate') OR
          (OLD.status='To Validate' AND NEW.status='Completed')) THEN RETURN NEW; END IF;
  IF EXISTS (
    WITH RECURSIVE lineage(id, parent) AS (
      SELECT NEW.id,NEW."rescheduledFromId"
      UNION
      SELECT v.id,v."rescheduledFromId" FROM "serviceVisit" v JOIN lineage l ON l.parent=v.id
        WHERE v."companyId"=NEW."companyId"
    )
    SELECT 1 FROM lineage l
    JOIN "serviceVisit" origin ON origin.id=l.id AND origin."companyId"=NEW."companyId"
    JOIN "serviceVisitReservation" r ON r."serviceVisitId"=origin.id AND r."companyId"=origin."companyId"
    WHERE r."sourceSnapshot" IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM "serviceVisitHistoricalPolicyReconciliation" h
      WHERE h."companyId"=r."companyId" AND h."reservationId"=r.id AND h."serviceVisitId"=origin.id
        AND h."sourceSnapshot"=r."sourceSnapshot" AND h."completionPolicy"=origin."completionPolicy"
        AND h."requiresSignature"=origin."requiresSignature"
    )
  ) OR EXISTS (
    WITH RECURSIVE lineage(id, parent) AS (
      SELECT NEW.id,NEW."rescheduledFromId"
      UNION
      SELECT v.id,v."rescheduledFromId" FROM "serviceVisit" v JOIN lineage l ON l.parent=v.id
        WHERE v."companyId"=NEW."companyId"
    )
    SELECT 1 FROM lineage l JOIN "serviceVisitLegacyAppointment" a
      ON a."serviceVisitId"=l.id AND a."companyId"=NEW."companyId" AND a.provenance <> 'carbon-compatibility'
    WHERE NOT EXISTS (
      SELECT 1 FROM "serviceVisitReservation" r JOIN "serviceVisitHistoricalPolicyReconciliation" h
        ON h."companyId"=r."companyId" AND h."reservationId"=r.id AND h."serviceVisitId"=a."serviceVisitId"
      JOIN "serviceVisit" origin ON origin.id=a."serviceVisitId" AND origin."companyId"=a."companyId"
      WHERE r."companyId"=a."companyId" AND r."serviceVisitId"=a."serviceVisitId" AND r."sourceSnapshot" IS NOT NULL
        AND h."sourceSnapshot"=r."sourceSnapshot" AND h."completionPolicy"=origin."completionPolicy"
        AND h."requiresSignature"=origin."requiresSignature"
    )
  ) THEN RAISE EXCEPTION 'VISIT_HISTORICAL_POLICY_PENDING: imported visit policy requires reconciliation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_imported_reservation_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE visit_status "serviceVisitStatus";
BEGIN
  IF TG_OP='DELETE' THEN
    IF OLD."sourceSnapshot" IS NOT NULL AND EXISTS (SELECT 1 FROM "serviceVisit" v
      WHERE v.id=OLD."serviceVisitId" AND v."companyId"=OLD."companyId") THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: imported reservation provenance is immutable' USING ERRCODE='23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP='UPDATE' AND OLD."sourceSnapshot" IS NOT NULL AND
    (NEW."sourceSnapshot",NEW."serviceVisitId",NEW."companyId") IS DISTINCT FROM
    (OLD."sourceSnapshot",OLD."serviceVisitId",OLD."companyId") THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: imported reservation provenance is immutable' USING ERRCODE='23514';
  END IF;
  IF NEW."sourceSnapshot" IS NOT NULL AND (TG_OP='INSERT' OR OLD."sourceSnapshot" IS NULL) THEN
    SELECT status INTO visit_status FROM "serviceVisit" WHERE id=NEW."serviceVisitId" AND "companyId"=NEW."companyId" FOR UPDATE;
    IF visit_status IS DISTINCT FROM 'Scheduled'::"serviceVisitStatus" THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: imported reservation requires a scheduled visit' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_historical_policy_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_historical_policy_guard" BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_historical_policy_guard();
DROP TRIGGER IF EXISTS "serviceVisitReservation_imported_guard" ON "serviceVisitReservation";
CREATE TRIGGER "serviceVisitReservation_imported_guard" BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitReservation"
  FOR EACH ROW WHEN (current_setting('app.backup_load',true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_imported_reservation_guard();
