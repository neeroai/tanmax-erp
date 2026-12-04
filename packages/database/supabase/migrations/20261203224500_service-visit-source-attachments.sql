-- SPDX-License-Identifier: AGPL-3.0-only
-- An observation links a legacy Inbox object to a request. It is not proof of
-- copied bytes, a closed set, or authorization to send the object.
CREATE TABLE IF NOT EXISTS "serviceVisitSourceAttachment" (
  id TEXT NOT NULL DEFAULT id('svsa'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "customerId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "legacyCompanyId" UUID NOT NULL,
  "legacyClientId" UUID NOT NULL,
  "externalRequestId" UUID NOT NULL,
  "sourceThreadId" UUID NOT NULL,
  "sourceMessageId" UUID NOT NULL,
  "sourceAttachmentId" UUID NOT NULL,
  filename TEXT NOT NULL CHECK (btrim(filename) <> '' AND length(filename) <= 500),
  "mediaType" TEXT NOT NULL CHECK (btrim("mediaType") <> '' AND length("mediaType") <= 255),
  "sourcePathHash" TEXT NOT NULL CHECK ("sourcePathHash" ~ '^[a-f0-9]{64}$'),
  "sourceBytes" BIGINT NOT NULL CHECK ("sourceBytes" > 0 AND "sourceBytes" <= 26214400),
  "sourceObservedAt" TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  "createdBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, "companyId"),
  UNIQUE ("companyId", "requestId", "sourceAttachmentId"),
  FOREIGN KEY ("requestId", "companyId", "customerId")
    REFERENCES "serviceVisitRequest" (id, "companyId", "customerId") ON DELETE RESTRICT
);
CREATE INDEX ON "serviceVisitSourceAttachment" ("companyId", "requestId");
ALTER TABLE "serviceVisitSourceAttachment" ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS visit_source_attachment_immutable ON "serviceVisitSourceAttachment";
CREATE TRIGGER visit_source_attachment_immutable BEFORE UPDATE OR DELETE ON "serviceVisitSourceAttachment"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delivery_envelope_immutable();

CREATE UNIQUE INDEX IF NOT EXISTS visit_source_attachment_scope_unique ON "serviceVisitSourceAttachment" (id, "companyId", "requestId", "customerId");
CREATE TABLE IF NOT EXISTS "serviceVisitSourceAttachmentCopy" (
  id TEXT NOT NULL DEFAULT id('svsc'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "customerId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "sourceAttachmentId" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  bytes BIGINT NOT NULL CHECK (bytes > 0 AND bytes <= 26214400),
  "createdBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, "companyId"),
  UNIQUE ("sourceAttachmentId", "companyId"),
  UNIQUE ("companyId", "objectKey"),
  FOREIGN KEY ("sourceAttachmentId", "companyId", "requestId", "customerId")
    REFERENCES "serviceVisitSourceAttachment" (id, "companyId", "requestId", "customerId") ON DELETE RESTRICT,
  CHECK (starts_with("objectKey", "companyId" || '/service-visit-request/' || "requestId" || '/' || "sourceAttachmentId" || '/'))
);
CREATE INDEX ON "serviceVisitSourceAttachmentCopy" ("companyId", "requestId");
ALTER TABLE "serviceVisitSourceAttachmentCopy" ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS visit_source_attachment_copy_immutable ON "serviceVisitSourceAttachmentCopy";
CREATE TRIGGER visit_source_attachment_copy_immutable BEFORE UPDATE OR DELETE ON "serviceVisitSourceAttachmentCopy"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delivery_envelope_immutable();

-- The source observer and copier lock this request first. A future sealing
-- operation must read its authoritative closure and copied set after this lock.
CREATE OR REPLACE FUNCTION public.service_visit_attachment_seal_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM "serviceVisitRequest" WHERE id=NEW."requestId" AND "companyId"=NEW."companyId"
    AND "customerId"=NEW."customerId" FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_ATTACHMENT_REQUEST_NOT_FOUND' USING ERRCODE='23503'; END IF;
  IF NEW.attachments='[]'::jsonb AND EXISTS (
    SELECT 1 FROM "serviceVisitRequestNoticeSnapshot" s WHERE s."companyId"=NEW."companyId" AND s."eventId"=NEW."eventId"
      AND jsonb_typeof(s."sourceClaim"->'context'->'fotos')='array'
      AND jsonb_array_length(s."sourceClaim"->'context'->'fotos') > 0
  ) THEN RAISE EXCEPTION 'VISIT_ATTACHMENT_SET_INCOMPLETE' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS visit_request_attachment_seal_guard ON "serviceVisitRequestAttachmentSeal";
CREATE TRIGGER visit_request_attachment_seal_guard BEFORE INSERT ON "serviceVisitRequestAttachmentSeal"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_attachment_seal_guard();

-- Until request-level download/upload authorization is implemented, these
-- bytes are service-only; broad company Storage policies must not expose them.
DROP POLICY IF EXISTS "Request attachments service only select" ON storage.objects;
CREATE POLICY "Request attachments service only select" ON storage.objects AS RESTRICTIVE FOR SELECT
  USING (NOT starts_with(name, bucket_id || '/service-visit-request/'));
DROP POLICY IF EXISTS "Request attachments service only insert" ON storage.objects;
CREATE POLICY "Request attachments service only insert" ON storage.objects AS RESTRICTIVE FOR INSERT
  WITH CHECK (NOT starts_with(name, bucket_id || '/service-visit-request/'));
DROP POLICY IF EXISTS "Request attachments service only update" ON storage.objects;
CREATE POLICY "Request attachments service only update" ON storage.objects AS RESTRICTIVE FOR UPDATE
  USING (NOT starts_with(name, bucket_id || '/service-visit-request/'))
  WITH CHECK (NOT starts_with(name, bucket_id || '/service-visit-request/'));
DROP POLICY IF EXISTS "Request attachments service only delete" ON storage.objects;
CREATE POLICY "Request attachments service only delete" ON storage.objects AS RESTRICTIVE FOR DELETE
  USING (NOT starts_with(name, bucket_id || '/service-visit-request/'));
