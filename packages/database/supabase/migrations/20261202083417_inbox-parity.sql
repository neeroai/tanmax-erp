-- Columns the Inbox screens and jobs were missing.

-- A deleted note leaves its line in the thread; its text and files are not shown.
ALTER TABLE "inboxNote" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP WITH TIME ZONE;
ALTER TABLE "inboxNote" ADD COLUMN IF NOT EXISTS "deletedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS "inboxNote_deletedBy_idx" ON "inboxNote" ("deletedBy") WHERE "deletedBy" IS NOT NULL;

-- Off: the classifier leaves the cases of this account without a type (a store chat).
ALTER TABLE "inboxAccount" ADD COLUMN IF NOT EXISTS "classifyCaseTypes" BOOLEAN NOT NULL DEFAULT TRUE;

-- A card that keeps failing is tried twice per change of the thread, then left alone.
ALTER TABLE "inboxCase" ADD COLUMN IF NOT EXISTS "aiCardAttempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "inboxCase" ADD COLUMN IF NOT EXISTS "aiCardTriedAt" TIMESTAMP WITH TIME ZONE;

-- Offered as a button when the customer sends a photo or a document without text.
ALTER TABLE "inboxAgentOption" ADD COLUMN IF NOT EXISTS "isFileReply" BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "fileMessage" TEXT NOT NULL DEFAULT '';
