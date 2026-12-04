-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Companies opt in by type. A visit keeps the rule that applied when it was
-- created, so editing a type does not rewrite earlier work or closed history.
ALTER TABLE "serviceVisitType" ADD COLUMN IF NOT EXISTS "requiresSignature" boolean NOT NULL DEFAULT false;
ALTER TABLE "serviceVisit" ADD COLUMN IF NOT EXISTS "requiresSignature" boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.service_visit_signature_rule_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW."visitTypeId" IS DISTINCT FROM OLD."visitTypeId" THEN
    SELECT t."requiresSignature" INTO NEW."requiresSignature" FROM "serviceVisitType" t
      WHERE t.id = NEW."visitTypeId" AND t."companyId" = NEW."companyId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'VISIT_TRANSITION: the visit type is unavailable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW."requiresSignature" IS DISTINCT FROM OLD."requiresSignature" THEN
    RAISE EXCEPTION 'VISIT_TRANSITION: the visit requirement is a snapshot' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.service_visit_signature_requirement_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."requiresSignature" AND (
    (OLD.status = 'In Progress' AND NEW.status = 'To Validate') OR
    (OLD.status = 'To Validate' AND NEW.status = 'Completed')
  ) AND (
    NULLIF(btrim(NEW."signedByName"), '') IS NULL OR
    NEW."signaturePath" IS NULL OR
    (NEW."signaturePath" <> NEW."companyId" || '/service-visit/' || NEW.id || '/signature.png' AND
      NOT starts_with(NEW."signaturePath", NEW."companyId" || '/service-visit/' || NEW.id || '/signatures/')) OR
    NOT EXISTS (SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = NEW."companyId" AND o.name = NEW."signaturePath")
  ) THEN
    RAISE EXCEPTION 'VISIT_SIGNATURE_REQUIRED: add the customer signature before reporting'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisit_10_signature_rule_snapshot" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_10_signature_rule_snapshot" BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_signature_rule_snapshot();
DROP TRIGGER IF EXISTS "serviceVisit_signature_requirement_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_signature_requirement_guard" BEFORE UPDATE ON "serviceVisit"
  FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION public.service_visit_signature_requirement_guard();
