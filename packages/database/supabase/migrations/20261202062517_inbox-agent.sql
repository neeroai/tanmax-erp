-- The WhatsApp agent: what it says per account, the contacts it talks to, what it
-- may answer from, and one row per customer message it handled.

CREATE TABLE IF NOT EXISTS "inboxAgentProfile" (
  "id" TEXT NOT NULL DEFAULT id('iap'),
  "companyId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  -- Who the agent is and what it helps with, in the company's own words.
  "instructions" TEXT NOT NULL DEFAULT '',
  -- Sent word for word by code, never by the model. Empty means it is not sent.
  "consentMessage" TEXT NOT NULL DEFAULT '',
  "handoffMessage" TEXT NOT NULL DEFAULT '',
  "outOfHoursMessage" TEXT NOT NULL DEFAULT '',
  "resumeMessage" TEXT NOT NULL DEFAULT '',
  "fallbackMessage" TEXT NOT NULL DEFAULT '',
  "errorMessage" TEXT NOT NULL DEFAULT '',
  "optOutMessage" TEXT NOT NULL DEFAULT '',
  -- Off: only the agent answers this account, so it has nobody to hand over to.
  "canHandOff" BOOLEAN NOT NULL DEFAULT TRUE,
  -- Who receives a chat the agent hands over.
  "handoffAssignee" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("accountId", "companyId") REFERENCES "inboxAccount"("id", "companyId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "inboxAgentProfile_companyId_accountId_key" ON "inboxAgentProfile" ("companyId", "accountId");
CREATE INDEX IF NOT EXISTS "inboxAgentProfile_accountId_idx" ON "inboxAgentProfile" ("accountId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxAgentProfile_handoffAssignee_idx" ON "inboxAgentProfile" ("handoffAssignee") WHERE "handoffAssignee" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxAgentProfile_createdBy_idx" ON "inboxAgentProfile" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxAgentProfile_updatedBy_idx" ON "inboxAgentProfile" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxContact" (
  "id" TEXT NOT NULL DEFAULT id('iwc'),
  "companyId" TEXT NOT NULL,
  -- The WhatsApp phone number id the contact wrote to, and the contact's own number.
  "account" TEXT NOT NULL,
  "phone" TEXT NOT NULL,
  "name" TEXT,
  "organization" TEXT,
  "email" TEXT,
  "city" TEXT,
  "consentSentAt" TIMESTAMP WITH TIME ZONE,
  "optOutAt" TIMESTAMP WITH TIME ZONE,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "inboxContact_companyId_account_phone_key" ON "inboxContact" ("companyId", "account", "phone");

CREATE TABLE IF NOT EXISTS "inboxKnowledge" (
  "id" TEXT NOT NULL DEFAULT id('ikn'),
  "companyId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "source" TEXT,
  -- Off: the agent does not answer from it.
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "inboxKnowledge_companyId_idx" ON "inboxKnowledge" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxKnowledge_search_idx" ON "inboxKnowledge" USING gin (to_tsvector('spanish', "title" || ' ' || "body"));
CREATE INDEX IF NOT EXISTS "inboxKnowledge_createdBy_idx" ON "inboxKnowledge" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxKnowledge_updatedBy_idx" ON "inboxKnowledge" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxAgentTurn" (
  "id" TEXT NOT NULL DEFAULT id('iat'),
  "companyId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Running' CHECK ("status" IN ('Running', 'Replied', 'Silent', 'Failed')),
  -- Why it stayed silent or failed.
  "reason" TEXT,
  "tools" TEXT[] NOT NULL DEFAULT '{}',
  "model" TEXT,
  "inputTokens" INTEGER,
  "outputTokens" INTEGER,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "finishedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("messageId", "companyId") REFERENCES "inboxMessage"("id", "companyId") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "inboxAgentTurn_companyId_messageId_key" ON "inboxAgentTurn" ("companyId", "messageId");
CREATE INDEX IF NOT EXISTS "inboxAgentTurn_conversationId_idx" ON "inboxAgentTurn" ("conversationId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxAgentTurn_messageId_idx" ON "inboxAgentTurn" ("messageId", "companyId");

ALTER TABLE "inboxAttachment" ADD COLUMN IF NOT EXISTS "transcriptAttempts" INTEGER NOT NULL DEFAULT 0;

-- Takes one attempt at a voice note before the paid call, so a crash never retries forever.
-- Returns the attempt's number, or 0: the limit is spent, it has text, or it is not this company's.
CREATE OR REPLACE FUNCTION inbox_transcript_attempt(p_company_id TEXT, p_attachment_id TEXT, p_max INTEGER)
RETURNS INTEGER
LANGUAGE sql SECURITY INVOKER
SET search_path = public
AS $$
  WITH taken AS (
    UPDATE "inboxAttachment" SET "transcriptAttempts" = "transcriptAttempts" + 1
    WHERE "id" = p_attachment_id AND "companyId" = p_company_id
      AND "transcript" IS NULL AND "transcriptAttempts" < p_max
    RETURNING "transcriptAttempts"
  )
  SELECT coalesce((SELECT "transcriptAttempts" FROM taken), 0);
$$;
REVOKE EXECUTE ON FUNCTION inbox_transcript_attempt(TEXT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION inbox_transcript_attempt(TEXT, TEXT, INTEGER) TO service_role;
