-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- A claim owns one immutable envelope per channel attempt. Secrets never live
-- here; only the verified sender, destination and rendered message are kept.
CREATE TABLE IF NOT EXISTS "serviceVisitRequestDeliveryEnvelope" (
  "id" TEXT NOT NULL DEFAULT id('svde'),
  "companyId" TEXT NOT NULL,
  "attemptId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "sender" TEXT NOT NULL,
  "recipient" TEXT NOT NULL,
  "message" JSONB NOT NULL,
  "sourceClientId" UUID NOT NULL,
  "sourceUserId" UUID NOT NULL,
  "sourceCompanyId" UUID NOT NULL,
  "sourceObservedAt" TIMESTAMPTZ NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE NO ACTION,
  "updatedAt" TIMESTAMPTZ,
  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("attemptId", "companyId") REFERENCES "serviceVisitRequestDeliveryAttempt"("id", "companyId") ON DELETE RESTRICT,
  UNIQUE ("attemptId", "companyId"),
  CHECK ("provider" = 'resend' AND btrim("sender") <> '' AND btrim("recipient") <> ''),
  CHECK ((jsonb_typeof("message") = 'object' AND
    jsonb_typeof("message"->'subject') = 'string' AND
    jsonb_typeof("message"->'text') = 'string' AND
    jsonb_typeof("message"->'html') = 'string' AND
    "message" - 'subject' - 'text' - 'html' = '{}'::jsonb AND
    octet_length("message"::text) <= 2000000) IS TRUE)
);
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryEnvelope_company_idx" ON "serviceVisitRequestDeliveryEnvelope" ("companyId");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryEnvelope_createdBy_idx" ON "serviceVisitRequestDeliveryEnvelope" ("createdBy");
CREATE INDEX IF NOT EXISTS "serviceVisitRequestDeliveryEnvelope_updatedBy_idx" ON "serviceVisitRequestDeliveryEnvelope" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
ALTER TABLE "serviceVisitRequestDeliveryEnvelope" ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.service_visit_delivery_envelope_immutable()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF current_setting('app.backup_load', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM "company" WHERE id = OLD."companyId") THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'VISIT_DELIVERY_ENVELOPE_IMMUTABLE' USING ERRCODE = '23514';
END;
$$;
DROP TRIGGER IF EXISTS delivery_envelope_immutable ON "serviceVisitRequestDeliveryEnvelope";
CREATE TRIGGER delivery_envelope_immutable BEFORE UPDATE OR DELETE ON "serviceVisitRequestDeliveryEnvelope"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delivery_envelope_immutable();
