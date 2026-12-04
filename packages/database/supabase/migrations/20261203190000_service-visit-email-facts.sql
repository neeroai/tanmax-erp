-- SPDX-License-Identifier: AGPL-3.0-only
-- The submitted facts are captured in the request transaction, never rebuilt
-- from the mutable request when an email is claimed.
CREATE UNIQUE INDEX IF NOT EXISTS service_visit_request_event_scope_unique
  ON "serviceVisitRequestEvent" (id, "companyId", "requestId");

CREATE TABLE IF NOT EXISTS "serviceVisitRequestNoticeSnapshot" (
  id TEXT NOT NULL DEFAULT id('svns'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "requestId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  facts JSONB NOT NULL CHECK (jsonb_typeof(facts) = 'object'),
  -- An untrusted source claim, not proof of ownership or completeness.
  "sourceClaim" JSONB CHECK ("sourceClaim" IS NULL OR jsonb_typeof("sourceClaim") = 'object'),
  "createdBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, "companyId"),
  UNIQUE ("eventId", "companyId"),
  FOREIGN KEY ("eventId", "companyId", "requestId")
    REFERENCES "serviceVisitRequestEvent" (id, "companyId", "requestId") ON DELETE CASCADE
);
CREATE INDEX ON "serviceVisitRequestNoticeSnapshot" ("companyId");
ALTER TABLE "serviceVisitRequestNoticeSnapshot" ENABLE ROW LEVEL SECURITY;
DROP TRIGGER IF EXISTS visit_notice_snapshot_immutable ON "serviceVisitRequestNoticeSnapshot";
CREATE TRIGGER visit_notice_snapshot_immutable BEFORE UPDATE OR DELETE ON "serviceVisitRequestNoticeSnapshot"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_delivery_envelope_immutable();

-- This table has no public write path. An operator must reconcile and verify
-- the exact source publication and corporate identity before inserting it.
-- No defaults are installed: absent/incomplete publication fails closed.
CREATE TABLE IF NOT EXISTS "serviceVisitEmailPublication" (
  id TEXT NOT NULL DEFAULT id('svep'),
  "companyId" TEXT NOT NULL REFERENCES "company"(id) ON DELETE CASCADE,
  "eventType" TEXT NOT NULL CHECK ("eventType" = 'submitted'),
  "sourcePublicationId" UUID NOT NULL,
  "sourceVersion" TEXT NOT NULL CHECK (btrim("sourceVersion") <> ''),
  "approvedBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "verifiedBy" TEXT NOT NULL REFERENCES "user"(id) ON DELETE NO ACTION,
  "verifiedAt" TIMESTAMPTZ NOT NULL,
  identity JSONB NOT NULL CHECK (jsonb_typeof(identity) = 'object'),
  template JSONB NOT NULL CHECK (jsonb_typeof(template) = 'object'),
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id, "companyId"),
  UNIQUE ("companyId", "eventType")
);
CREATE INDEX ON "serviceVisitEmailPublication" ("companyId");
ALTER TABLE "serviceVisitEmailPublication" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "serviceVisitRequestDeliveryEnvelope" DROP CONSTRAINT IF EXISTS visit_envelope_publication_provenance;
ALTER TABLE "serviceVisitRequestDeliveryEnvelope"
  ADD COLUMN IF NOT EXISTS "publicationId" TEXT,
  ADD COLUMN IF NOT EXISTS "publicationVersion" TEXT,
  ADD COLUMN IF NOT EXISTS "noticeSnapshotId" TEXT,
  ADD COLUMN IF NOT EXISTS "attachmentSealId" TEXT,
  ADD COLUMN IF NOT EXISTS "attachmentManifest" JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof("attachmentManifest")='array' AND jsonb_array_length("attachmentManifest") <= 20),
  ADD COLUMN IF NOT EXISTS "replyTo" TEXT,
  ADD CONSTRAINT visit_envelope_publication_provenance CHECK (
    ("publicationId" IS NULL AND "publicationVersion" IS NULL AND "noticeSnapshotId" IS NULL AND "attachmentSealId" IS NULL AND "replyTo" IS NULL) OR
    ("publicationId" IS NOT NULL AND "publicationVersion" IS NOT NULL AND "noticeSnapshotId" IS NOT NULL AND "attachmentSealId" IS NOT NULL AND "replyTo" IS NOT NULL)
  );
