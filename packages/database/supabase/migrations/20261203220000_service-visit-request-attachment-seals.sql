-- SPDX-License-Identifier: AGPL-3.0-only
-- No source emits a trustworthy closure today, especially WhatsApp where new
-- photographs may be appended after submission. There is deliberately no
-- publication operation here: an importer must verify the closed source set,
-- object ownership and durable copies before inserting a seal.
CREATE TABLE IF NOT EXISTS "serviceVisitRequestAttachmentSeal" (
  id TEXT NOT NULL DEFAULT id('svseal'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "customerId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "legacyCompanyId" UUID NOT NULL,
  "legacyClientId" UUID NOT NULL,
  "externalRequestId" UUID NOT NULL,
  "sourceRevision" TEXT NOT NULL CHECK (btrim("sourceRevision") <> ''),
  attachments JSONB NOT NULL CHECK (jsonb_typeof(attachments)='array' AND jsonb_array_length(attachments) <= 20),
  "verifiedBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "verifiedAt" TIMESTAMPTZ NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, "companyId"),
  UNIQUE ("eventId", "companyId"),
  FOREIGN KEY ("requestId", "companyId", "customerId")
    REFERENCES "serviceVisitRequest" (id, "companyId", "customerId") ON DELETE RESTRICT,
  FOREIGN KEY ("eventId", "companyId", "requestId")
    REFERENCES "serviceVisitRequestEvent" (id, "companyId", "requestId") ON DELETE CASCADE
);
CREATE INDEX ON "serviceVisitRequestAttachmentSeal" ("companyId");
ALTER TABLE "serviceVisitRequestAttachmentSeal" ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS visit_request_attachment_seal_immutable ON "serviceVisitRequestAttachmentSeal";
CREATE TRIGGER visit_request_attachment_seal_immutable BEFORE UPDATE OR DELETE ON "serviceVisitRequestAttachmentSeal"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delivery_envelope_immutable();
