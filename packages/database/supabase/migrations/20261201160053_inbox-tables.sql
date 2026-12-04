-- Inbox: the conversations a company holds with its contacts over email, WhatsApp
-- and internal tickets, one thread per conversation.
--
-- inboxConversation  one thread; status Open/Closed, who owns it, who it is with.
-- inboxMessage       one copy per message (dedupeKey unique per company: a retried
--                    webhook or a second mailbox is the same row).
-- inboxAttachment    a file of a message, stored in the company's storage bucket.
-- inboxRead          when a person last read a conversation (their own mark).
-- Internal notes on a conversation are "note" rows with documentId = the conversation.
--
-- A message and an attachment reference their parent with the company in the key,
-- so neither can join another company's thread. RLS: src/authz/manifest.ts.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxChannel') THEN
    CREATE TYPE "inboxChannel" AS ENUM ('Email', 'WhatsApp', 'Internal');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxConversationStatus') THEN
    CREATE TYPE "inboxConversationStatus" AS ENUM ('Open', 'Closed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxMessageDirection') THEN
    CREATE TYPE "inboxMessageDirection" AS ENUM ('Inbound', 'Outbound');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxDeliveryStatus') THEN
    CREATE TYPE "inboxDeliveryStatus" AS ENUM ('Sending', 'Sent', 'Failed');
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "inboxConversation" (
  "id" TEXT NOT NULL DEFAULT id('ic'),
  "companyId" TEXT NOT NULL,
  "channel" "inboxChannel" NOT NULL,
  -- The company's own address or number the conversation arrived on.
  "account" TEXT,
  "subject" TEXT,
  "status" "inboxConversationStatus" NOT NULL DEFAULT 'Open',
  "assigneeId" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "contactId" TEXT REFERENCES "contact"("id") ON DELETE SET NULL,
  "customerId" TEXT,
  -- As the channel gave them, kept when no contact matches yet.
  "contactName" TEXT,
  "contactEmail" TEXT,
  "contactPhone" TEXT,
  "isNoise" BOOLEAN NOT NULL DEFAULT FALSE,
  "isSpam" BOOLEAN NOT NULL DEFAULT FALSE,
  -- The first inbound message nobody has answered; any reply clears it.
  "waitingSince" TIMESTAMP WITH TIME ZONE,
  "lastMessageAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "lastInboundAt" TIMESTAMP WITH TIME ZONE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("customerId", "companyId") REFERENCES "customer"("id", "companyId") ON DELETE SET NULL ("customerId")
);

CREATE INDEX IF NOT EXISTS "inboxConversation_companyId_idx" ON "inboxConversation" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxConversation_companyId_lastMessageAt_idx" ON "inboxConversation" ("companyId", "lastMessageAt" DESC);
CREATE INDEX IF NOT EXISTS "inboxConversation_assigneeId_idx" ON "inboxConversation" ("assigneeId") WHERE "assigneeId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_contactId_idx" ON "inboxConversation" ("contactId") WHERE "contactId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_customerId_idx" ON "inboxConversation" ("customerId", "companyId") WHERE "customerId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_contactEmail_idx" ON "inboxConversation" ("companyId", lower("contactEmail")) WHERE "contactEmail" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_contactPhone_idx" ON "inboxConversation" ("companyId", "contactPhone") WHERE "contactPhone" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_createdBy_idx" ON "inboxConversation" ("createdBy");

CREATE TABLE IF NOT EXISTS "inboxMessage" (
  "id" TEXT NOT NULL DEFAULT id('im'),
  "companyId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "direction" "inboxMessageDirection" NOT NULL,
  -- The provider's id (an email service id, a WhatsApp message id).
  "externalId" TEXT,
  -- One per message: the Message-ID, else the provider id.
  "dedupeKey" TEXT NOT NULL,
  "messageId" TEXT,
  "inReplyTo" TEXT,
  "referenceIds" TEXT[] NOT NULL DEFAULT '{}',
  "fromAddress" TEXT,
  "fromName" TEXT,
  "toAddresses" TEXT[] NOT NULL DEFAULT '{}',
  "ccAddresses" TEXT[] NOT NULL DEFAULT '{}',
  "bccAddresses" TEXT[] NOT NULL DEFAULT '{}',
  -- The company addresses a copy arrived at.
  "mailboxes" TEXT[] NOT NULL DEFAULT '{}',
  "subject" TEXT,
  "bodyText" TEXT,
  "bodyHtml" TEXT,
  "isNoise" BOOLEAN NOT NULL DEFAULT FALSE,
  -- Set only on a reply sent from the inbox; an outbound copy from another
  -- mail client has none.
  "deliveryStatus" "inboxDeliveryStatus",
  "deliveryError" TEXT,
  -- Marks a reply we send, so its copy coming back joins this row.
  "sendToken" TEXT,
  "sentBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "receivedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE
);

DO $$ BEGIN
  ALTER TABLE "inboxMessage" DROP CONSTRAINT IF EXISTS "inboxMessage_deliveryStatus_outbound";
  ALTER TABLE "inboxMessage" ADD CONSTRAINT "inboxMessage_deliveryStatus_outbound"
    CHECK ("deliveryStatus" IS NULL OR "direction" = 'Outbound');
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "inboxMessage_companyId_dedupeKey_key" ON "inboxMessage" ("companyId", "dedupeKey");
CREATE UNIQUE INDEX IF NOT EXISTS "inboxMessage_companyId_externalId_key" ON "inboxMessage" ("companyId", "externalId") WHERE "externalId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "inboxMessage_companyId_sendToken_key" ON "inboxMessage" ("companyId", "sendToken") WHERE "sendToken" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxMessage_companyId_idx" ON "inboxMessage" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxMessage_conversationId_receivedAt_idx" ON "inboxMessage" ("conversationId", "companyId", "receivedAt" DESC);
CREATE INDEX IF NOT EXISTS "inboxMessage_inReplyTo_idx" ON "inboxMessage" ("companyId", "inReplyTo") WHERE "inReplyTo" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxMessage_sentBy_idx" ON "inboxMessage" ("sentBy") WHERE "sentBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxMessage_createdBy_idx" ON "inboxMessage" ("createdBy");

CREATE TABLE IF NOT EXISTS "inboxAttachment" (
  "id" TEXT NOT NULL DEFAULT id('ia'),
  "companyId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "contentType" TEXT,
  "size" INTEGER,
  -- The Content-ID an HTML body cites for an inline image.
  "contentId" TEXT,
  -- The file's path in the company's storage bucket.
  "storagePath" TEXT,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("messageId", "companyId") REFERENCES "inboxMessage"("id", "companyId") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "inboxAttachment_companyId_idx" ON "inboxAttachment" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxAttachment_messageId_idx" ON "inboxAttachment" ("messageId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxAttachment_createdBy_idx" ON "inboxAttachment" ("createdBy");

CREATE TABLE IF NOT EXISTS "inboxRead" (
  "conversationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "companyId" TEXT NOT NULL,
  "readAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  PRIMARY KEY ("conversationId", "userId", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "inboxRead_companyId_idx" ON "inboxRead" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxRead_userId_idx" ON "inboxRead" ("userId", "companyId");

-- Each role starts with the Inbox level it has on Sales; Usuarios adjusts it after.
INSERT INTO "permission" ("companyId", "employeeTypeId", "module", "level", "createdBy")
SELECT p."companyId", p."employeeTypeId", 'Inbox'::"module", p."level", 'system'
FROM "permission" p
WHERE p."module" = 'Sales'
  AND p."employeeTypeId" IS NOT NULL
  AND p."page" IS NULL
ON CONFLICT ("companyId", "employeeTypeId", "userId", "apiKeyId", "module", "page") DO NOTHING;
