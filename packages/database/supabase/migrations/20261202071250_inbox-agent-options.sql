-- The menu and buttons of the WhatsApp agent, and the survey of a closed chat.

CREATE TABLE IF NOT EXISTS "inboxAgentOption" (
  "id" TEXT NOT NULL DEFAULT id('iao'),
  "companyId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  -- WhatsApp cuts a button at 20 characters and a list row's description at 72.
  "title" TEXT NOT NULL CHECK (char_length("title") BETWEEN 1 AND 20),
  "description" TEXT NOT NULL DEFAULT '' CHECK (char_length("description") <= 72),
  -- Sent word for word when tapped. Empty: the model answers, with "instructions".
  "answer" TEXT NOT NULL DEFAULT '',
  -- Sent as a link button with the answer.
  "url" TEXT CHECK ("url" IS NULL OR "url" ~ '^https://'),
  "instructions" TEXT NOT NULL DEFAULT '',
  -- Also offered as a button after each reply.
  "isQuickReply" BOOLEAN NOT NULL DEFAULT FALSE,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("accountId", "companyId") REFERENCES "inboxAccount"("id", "companyId") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "inboxAgentOption_accountId_idx" ON "inboxAgentOption" ("accountId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxAgentOption_companyId_idx" ON "inboxAgentOption" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxAgentOption_createdBy_idx" ON "inboxAgentOption" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxAgentOption_updatedBy_idx" ON "inboxAgentOption" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "menuMessage" TEXT NOT NULL DEFAULT '';
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "menuLabel" TEXT NOT NULL DEFAULT '';
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "nextStepMessage" TEXT NOT NULL DEFAULT '';
-- Empty: it hands over without asking first.
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "confirmHandoffMessage" TEXT NOT NULL DEFAULT '';
-- Empty: no reminder when the customer does nothing with a link.
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "linkFollowUpMessage" TEXT NOT NULL DEFAULT '';
-- Empty: no survey.
ALTER TABLE "inboxAgentProfile" ADD COLUMN IF NOT EXISTS "surveyMessage" TEXT NOT NULL DEFAULT '';

-- What an outbound WhatsApp message sends in place of text, and the option an inbound one tapped.
ALTER TABLE "inboxMessage" ADD COLUMN IF NOT EXISTS "interactive" JSONB;
ALTER TABLE "inboxMessage" ADD COLUMN IF NOT EXISTS "replyOptionId" TEXT;

-- The customer's answer to the survey of the last close.
ALTER TABLE "inboxConversation" ADD COLUMN IF NOT EXISTS "surveyScore" TEXT;
ALTER TABLE "inboxConversation" DROP CONSTRAINT IF EXISTS "inboxConversation_surveyScore_check";
ALTER TABLE "inboxConversation" ADD CONSTRAINT "inboxConversation_surveyScore_check"
  CHECK ("surveyScore" IS NULL OR "surveyScore" IN ('Good', 'Fair', 'Poor'));
