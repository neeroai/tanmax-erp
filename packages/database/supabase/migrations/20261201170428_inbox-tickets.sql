-- Inbox tickets: the conversation is the ticket. It carries the owner, one clock
-- (waitingSince → responseDueAt), the follow-up day, the close proposal and the
-- close. A conversation holds 0..N cases (what the customer asks for: a type, a
-- state, what is missing, a link to a quote or an order). Cases have no owner of
-- their own, so owner and state cannot drift between two records.
--
-- New tables:
--   inboxCase         a request inside a conversation
--   inboxNote         an internal note, readable only with the Inbox (not the shared "note" table)
--   inboxEvent        the conversation's history (assigned, closed, spam, reopened…)
--   inboxSettings     per company: who may close, response time, business hours
--   inboxHoliday      per company: days the clock does not run
--   inboxAccount      per company: the mailboxes and numbers it answers on, with a label
--   inboxCaseType     per company: the kinds of request and their default owner
--   inboxSignature    per person: the email signature
-- RLS: src/authz/manifest.ts.

-- ─── Enums ─────────────────────────────────────────────────────────────────────

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxAttendedBy') THEN
    CREATE TYPE "inboxAttendedBy" AS ENUM ('Person', 'Agent');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxCounterparty') THEN
    CREATE TYPE "inboxCounterparty" AS ENUM ('Customer', 'Supplier', 'Internal', 'System');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxCaseStatus') THEN
    CREATE TYPE "inboxCaseStatus" AS ENUM ('Team', 'Waiting', 'Ready', 'Closed', 'Discarded');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'inboxEventType') THEN
    CREATE TYPE "inboxEventType" AS ENUM (
      'Assigned', 'Closed', 'Reopened', 'CloseProposed', 'CloseReturned', 'Spam', 'NotSpam',
      'AttendedBy', 'FollowUp', 'Transferred', 'CaseOpened', 'CaseStatus', 'CaseType',
      'CaseMerged', 'CaseDiscarded', 'Counterparty', 'CustomerLinked'
    );
  END IF;
END $$;

-- ─── Settings ──────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "inboxSettings" (
  "companyId" TEXT NOT NULL,
  -- On: only a person with Dirección at Edit closes; the others propose the close.
  "onlyAuthorizerCloses" BOOLEAN NOT NULL DEFAULT TRUE,
  -- Business hours a new customer message gives the team to answer.
  "responseHours" NUMERIC NOT NULL DEFAULT 4 CHECK ("responseHours" > 0),
  -- Business days a case waits on the customer before it returns to the team.
  "reviewDays" INTEGER NOT NULL DEFAULT 3 CHECK ("reviewDays" > 0),
  "businessHoursStart" TIME NOT NULL DEFAULT '09:00',
  "businessHoursEnd" TIME NOT NULL DEFAULT '18:00',
  -- ISO weekdays, 1 = Monday.
  "businessDays" INTEGER[] NOT NULL DEFAULT '{1,2,3,4,5}',
  -- Who receives a new conversation nobody else took.
  "defaultAssignee" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  -- Email domains of the team: mail only to them is not an answer to the customer.
  "teamDomains" TEXT[] NOT NULL DEFAULT '{}',
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  CHECK ("businessHoursEnd" > "businessHoursStart")
);
CREATE INDEX IF NOT EXISTS "inboxSettings_updatedBy_idx" ON "inboxSettings" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxSettings_defaultAssignee_idx" ON "inboxSettings" ("defaultAssignee") WHERE "defaultAssignee" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxHoliday" (
  "companyId" TEXT NOT NULL,
  "date" DATE NOT NULL,
  "name" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("companyId", "date"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "inboxHoliday_createdBy_idx" ON "inboxHoliday" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxHoliday_updatedBy_idx" ON "inboxHoliday" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxAccount" (
  "id" TEXT NOT NULL DEFAULT id('iac'),
  "companyId" TEXT NOT NULL,
  "channel" "inboxChannel" NOT NULL,
  -- The mailbox address, or the WhatsApp phone number id.
  "address" TEXT NOT NULL,
  -- What people call it; a label shown on rows and as its own view.
  "label" TEXT NOT NULL,
  "showAsView" BOOLEAN NOT NULL DEFAULT FALSE,
  -- The AI agent answers chats on this account.
  "agentEnabled" BOOLEAN NOT NULL DEFAULT FALSE,
  -- The account replies leave from when the conversation names none.
  "isDefault" BOOLEAN NOT NULL DEFAULT FALSE,
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "inboxAccount_companyId_channel_address_key" ON "inboxAccount" ("companyId", "channel", lower("address"));
CREATE UNIQUE INDEX IF NOT EXISTS "inboxAccount_companyId_channel_default_key" ON "inboxAccount" ("companyId", "channel") WHERE "isDefault";
CREATE INDEX IF NOT EXISTS "inboxAccount_companyId_idx" ON "inboxAccount" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxAccount_createdBy_idx" ON "inboxAccount" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxAccount_updatedBy_idx" ON "inboxAccount" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxCaseType" (
  "id" TEXT NOT NULL DEFAULT id('ict'),
  "companyId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  -- Who owns a conversation whose first case is of this type, unless someone took it.
  "defaultAssignee" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "active" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "inboxCaseType_companyId_name_key" ON "inboxCaseType" ("companyId", lower("name"));
CREATE INDEX IF NOT EXISTS "inboxCaseType_defaultAssignee_idx" ON "inboxCaseType" ("defaultAssignee") WHERE "defaultAssignee" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCaseType_createdBy_idx" ON "inboxCaseType" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxCaseType_updatedBy_idx" ON "inboxCaseType" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxSignature" (
  "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "companyId" TEXT NOT NULL,
  "signature" TEXT NOT NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  PRIMARY KEY ("userId", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS "inboxSignature_companyId_idx" ON "inboxSignature" ("companyId");

-- ─── The conversation is the ticket ────────────────────────────────────────────

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'inboxConversation' AND column_name = 'assigneeId') THEN
    ALTER TABLE "inboxConversation" RENAME COLUMN "assigneeId" TO "assignee";
    ALTER INDEX IF EXISTS "inboxConversation_assigneeId_idx" RENAME TO "inboxConversation_assignee_idx";
  END IF;
END $$;

ALTER TABLE "inboxConversation"
  -- The number people search by ("#1183"); kept from the system the history came from.
  ADD COLUMN IF NOT EXISTS "ticketNumber" INTEGER,
  -- When the team must answer by: waitingSince plus the response hours, in business time.
  ADD COLUMN IF NOT EXISTS "responseDueAt" TIMESTAMP WITH TIME ZONE,
  -- The day someone agreed to come back to it.
  ADD COLUMN IF NOT EXISTS "followUpDate" DATE,
  ADD COLUMN IF NOT EXISTS "followUpSetBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "followUpSetAt" TIMESTAMP WITH TIME ZONE,
  -- A person proposes the close, saying what was delivered; an authorizer closes.
  ADD COLUMN IF NOT EXISTS "closeProposedAt" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "closeProposedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS "closeProposedNote" TEXT,
  ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "closedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  -- On a chat channel, whether the AI agent or a person answers it.
  ADD COLUMN IF NOT EXISTS "attendedBy" "inboxAttendedBy" NOT NULL DEFAULT 'Person',
  ADD COLUMN IF NOT EXISTS "counterparty" "inboxCounterparty",
  ADD COLUMN IF NOT EXISTS "mergedIntoId" TEXT,
  -- Where it came from (an ad referral, a store order, a person's ticket).
  ADD COLUMN IF NOT EXISTS "origin" JSONB,
  ADD COLUMN IF NOT EXISTS "agentHandoffAt" TIMESTAMP WITH TIME ZONE;

DO $$ BEGIN
  ALTER TABLE "inboxConversation" DROP CONSTRAINT IF EXISTS "inboxConversation_closeProposal_note";
  ALTER TABLE "inboxConversation" ADD CONSTRAINT "inboxConversation_closeProposal_note"
    CHECK ("closeProposedAt" IS NULL OR length(btrim(coalesce("closeProposedNote", ''))) >= 3);
  ALTER TABLE "inboxConversation" DROP CONSTRAINT IF EXISTS "inboxConversation_mergedIntoId_fkey";
  ALTER TABLE "inboxConversation" ADD CONSTRAINT "inboxConversation_mergedIntoId_fkey"
    FOREIGN KEY ("mergedIntoId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE SET NULL ("mergedIntoId");
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "inboxConversation_companyId_ticketNumber_key" ON "inboxConversation" ("companyId", "ticketNumber");
CREATE INDEX IF NOT EXISTS "inboxConversation_followUpSetBy_idx" ON "inboxConversation" ("followUpSetBy") WHERE "followUpSetBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_closeProposedBy_idx" ON "inboxConversation" ("closeProposedBy") WHERE "closeProposedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_closedBy_idx" ON "inboxConversation" ("closedBy") WHERE "closedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_mergedIntoId_idx" ON "inboxConversation" ("mergedIntoId", "companyId") WHERE "mergedIntoId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_updatedBy_idx" ON "inboxConversation" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxConversation_open_idx" ON "inboxConversation" ("companyId", "status", "assignee");

-- ─── Cases ─────────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "inboxCase" (
  "id" TEXT NOT NULL DEFAULT id('ik'),
  "companyId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "caseTypeId" TEXT,
  "status" "inboxCaseStatus" NOT NULL DEFAULT 'Team',
  "title" TEXT,
  -- The next step the team agreed, in words.
  "nextStep" TEXT,
  -- What is still missing from the customer.
  "missing" TEXT[] NOT NULL DEFAULT '{}',
  -- Data read from the messages, each value with where it came from.
  "data" JSONB,
  -- The AI's reading of the case: proposal, pending items, actions, alerts.
  "aiCard" JSONB,
  "aiCardAt" TIMESTAMP WITH TIME ZONE,
  -- Set when a person picked the type; the AI does not change it after that.
  "typeConfirmedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "quoteId" TEXT REFERENCES "quote"("id") ON DELETE SET NULL,
  "salesOrderId" TEXT REFERENCES "salesOrder"("id") ON DELETE SET NULL,
  -- While waiting on the customer: when it returns to the team.
  "reviewAt" TIMESTAMP WITH TIME ZONE,
  "closeNote" TEXT,
  "closedAt" TIMESTAMP WITH TIME ZONE,
  "closedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "discardReason" TEXT,
  "mergedIntoId" TEXT,
  -- How it began: Classifier, Person, Ticket, Store…
  "origin" TEXT,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("caseTypeId", "companyId") REFERENCES "inboxCaseType"("id", "companyId") ON DELETE SET NULL ("caseTypeId"),
  FOREIGN KEY ("mergedIntoId", "companyId") REFERENCES "inboxCase"("id", "companyId") ON DELETE SET NULL ("mergedIntoId"),
  CHECK ("status" <> 'Ready' OR length(btrim(coalesce("closeNote", ''))) >= 3),
  CHECK ("status" <> 'Discarded' OR "discardReason" IS NOT NULL OR "mergedIntoId" IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS "inboxCase_companyId_idx" ON "inboxCase" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxCase_conversationId_idx" ON "inboxCase" ("conversationId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxCase_caseTypeId_idx" ON "inboxCase" ("caseTypeId", "companyId") WHERE "caseTypeId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_mergedIntoId_idx" ON "inboxCase" ("mergedIntoId", "companyId") WHERE "mergedIntoId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_quoteId_idx" ON "inboxCase" ("quoteId") WHERE "quoteId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_salesOrderId_idx" ON "inboxCase" ("salesOrderId") WHERE "salesOrderId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_typeConfirmedBy_idx" ON "inboxCase" ("typeConfirmedBy") WHERE "typeConfirmedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_closedBy_idx" ON "inboxCase" ("closedBy") WHERE "closedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_createdBy_idx" ON "inboxCase" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxCase_updatedBy_idx" ON "inboxCase" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxCase_reviewAt_idx" ON "inboxCase" ("reviewAt") WHERE "status" = 'Waiting';

ALTER TABLE "inboxMessage"
  -- The case a team reply answers; the other cases of the conversation keep their state.
  ADD COLUMN IF NOT EXISTS "caseId" TEXT,
  ADD COLUMN IF NOT EXISTS "byAgent" BOOLEAN NOT NULL DEFAULT FALSE,
  -- When a scheduled reply leaves (the undo window ends).
  ADD COLUMN IF NOT EXISTS "sendAt" TIMESTAMP WITH TIME ZONE;

DO $$ BEGIN
  ALTER TABLE "inboxMessage" DROP CONSTRAINT IF EXISTS "inboxMessage_caseId_fkey";
  ALTER TABLE "inboxMessage" ADD CONSTRAINT "inboxMessage_caseId_fkey"
    FOREIGN KEY ("caseId", "companyId") REFERENCES "inboxCase"("id", "companyId") ON DELETE SET NULL ("caseId");
END $$;
CREATE INDEX IF NOT EXISTS "inboxMessage_caseId_idx" ON "inboxMessage" ("caseId", "companyId") WHERE "caseId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxMessage_updatedBy_idx" ON "inboxMessage" ("updatedBy") WHERE "updatedBy" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxMessage_scheduled_idx" ON "inboxMessage" ("sendAt") WHERE "deliveryStatus" = 'Sending' OR "sendAt" IS NOT NULL;

-- ─── Notes and history ─────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS "inboxNote" (
  "id" TEXT NOT NULL DEFAULT id('in'),
  "companyId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "caseId" TEXT,
  "body" TEXT NOT NULL,
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("caseId", "companyId") REFERENCES "inboxCase"("id", "companyId") ON DELETE SET NULL ("caseId")
);
CREATE INDEX IF NOT EXISTS "inboxNote_companyId_idx" ON "inboxNote" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxNote_conversationId_idx" ON "inboxNote" ("conversationId", "companyId");
CREATE INDEX IF NOT EXISTS "inboxNote_caseId_idx" ON "inboxNote" ("caseId", "companyId") WHERE "caseId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxNote_createdBy_idx" ON "inboxNote" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxNote_updatedBy_idx" ON "inboxNote" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

-- An attachment belongs to a message or to a note, never both.
ALTER TABLE "inboxAttachment" ALTER COLUMN "messageId" DROP NOT NULL;
ALTER TABLE "inboxAttachment" ADD COLUMN IF NOT EXISTS "noteId" TEXT;
-- A voice note's words, once transcribed.
ALTER TABLE "inboxAttachment" ADD COLUMN IF NOT EXISTS "transcript" TEXT;
DO $$ BEGIN
  ALTER TABLE "inboxAttachment" DROP CONSTRAINT IF EXISTS "inboxAttachment_noteId_fkey";
  ALTER TABLE "inboxAttachment" ADD CONSTRAINT "inboxAttachment_noteId_fkey"
    FOREIGN KEY ("noteId", "companyId") REFERENCES "inboxNote"("id", "companyId") ON DELETE CASCADE;
  ALTER TABLE "inboxAttachment" DROP CONSTRAINT IF EXISTS "inboxAttachment_one_parent";
  ALTER TABLE "inboxAttachment" ADD CONSTRAINT "inboxAttachment_one_parent"
    CHECK (("messageId" IS NULL) <> ("noteId" IS NULL));
END $$;
CREATE INDEX IF NOT EXISTS "inboxAttachment_noteId_idx" ON "inboxAttachment" ("noteId", "companyId") WHERE "noteId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxAttachment_updatedBy_idx" ON "inboxAttachment" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

CREATE TABLE IF NOT EXISTS "inboxEvent" (
  "id" TEXT NOT NULL DEFAULT id('ie'),
  "companyId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "caseId" TEXT,
  "type" "inboxEventType" NOT NULL,
  -- The values the event changed: { from, to, reason, … }.
  "data" JSONB NOT NULL DEFAULT '{}',
  -- 'system' for the clock, the channels and the AI.
  "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,

  PRIMARY KEY ("id", "companyId"),
  FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE,
  FOREIGN KEY ("conversationId", "companyId") REFERENCES "inboxConversation"("id", "companyId") ON DELETE CASCADE,
  FOREIGN KEY ("caseId", "companyId") REFERENCES "inboxCase"("id", "companyId") ON DELETE SET NULL ("caseId")
);
CREATE INDEX IF NOT EXISTS "inboxEvent_companyId_idx" ON "inboxEvent" ("companyId");
CREATE INDEX IF NOT EXISTS "inboxEvent_conversationId_idx" ON "inboxEvent" ("conversationId", "companyId", "createdAt");
CREATE INDEX IF NOT EXISTS "inboxEvent_caseId_idx" ON "inboxEvent" ("caseId", "companyId") WHERE "caseId" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "inboxEvent_createdBy_idx" ON "inboxEvent" ("createdBy");
CREATE INDEX IF NOT EXISTS "inboxEvent_updatedBy_idx" ON "inboxEvent" ("updatedBy") WHERE "updatedBy" IS NOT NULL;

-- ─── The business-hours clock ──────────────────────────────────────────────────

-- p_from plus p_hours of the company's business time (its hours, weekdays,
-- holidays and timezone). Invoker: it reads only the company's own settings.
CREATE OR REPLACE FUNCTION inbox_business_add(p_company_id TEXT, p_from TIMESTAMPTZ, p_hours NUMERIC)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_start TIME := '09:00';
  v_end TIME := '18:00';
  v_days INTEGER[] := '{1,2,3,4,5}';
  v_tz TEXT;
  v_local TIMESTAMP;
  v_left NUMERIC := p_hours * 60;
  v_avail NUMERIC;
  v_day DATE;
  i INTEGER := 0;
BEGIN
  SELECT s."businessHoursStart", s."businessHoursEnd", s."businessDays"
    INTO v_start, v_end, v_days
  FROM "inboxSettings" s WHERE s."companyId" = p_company_id;
  IF NOT FOUND THEN
    v_start := '09:00'; v_end := '18:00'; v_days := '{1,2,3,4,5}';
  END IF;
  SELECT coalesce(nullif(c."timezone", ''), 'America/Mexico_City') INTO v_tz
  FROM "company" c WHERE c."id" = p_company_id;
  v_tz := coalesce(v_tz, 'America/Mexico_City');
  v_local := p_from AT TIME ZONE v_tz;

  WHILE v_left > 0 AND i < 1000 LOOP
    i := i + 1;
    v_day := v_local::date;
    IF NOT (extract(isodow FROM v_day)::int = ANY (v_days))
       OR EXISTS (SELECT 1 FROM "inboxHoliday" h WHERE h."companyId" = p_company_id AND h."date" = v_day) THEN
      v_local := (v_day + 1) + v_start;
      CONTINUE;
    END IF;
    IF v_local::time < v_start THEN
      v_local := v_day + v_start;
    END IF;
    IF v_local::time >= v_end THEN
      v_local := (v_day + 1) + v_start;
      CONTINUE;
    END IF;
    v_avail := extract(epoch FROM (v_end - v_local::time)) / 60;
    IF v_left <= v_avail THEN
      v_local := v_local + make_interval(secs => v_left * 60);
      v_left := 0;
    ELSE
      v_left := v_left - v_avail;
      v_local := (v_day + 1) + v_start;
    END IF;
  END LOOP;

  RETURN v_local AT TIME ZONE v_tz;
END;
$$;

-- 09:00 (business start) of a day, in the company's time.
CREATE OR REPLACE FUNCTION inbox_business_morning(p_company_id TEXT, p_day DATE)
RETURNS TIMESTAMPTZ
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = public
AS $$
  SELECT (p_day + coalesce((SELECT s."businessHoursStart" FROM "inboxSettings" s WHERE s."companyId" = p_company_id), '09:00'::time))
    AT TIME ZONE coalesce((SELECT nullif(c."timezone", '') FROM "company" c WHERE c."id" = p_company_id), 'America/Mexico_City');
$$;

-- ─── Ticket numbers ────────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION inbox_conversation_number()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF NEW."ticketNumber" IS NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('inboxTicketNumber:' || NEW."companyId"));
    SELECT coalesce(max(c."ticketNumber"), 0) + 1 INTO NEW."ticketNumber"
    FROM "inboxConversation" c WHERE c."companyId" = NEW."companyId";
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "inboxConversation_number" ON "inboxConversation";
CREATE TRIGGER "inboxConversation_number"
  BEFORE INSERT ON "inboxConversation"
  FOR EACH ROW EXECUTE FUNCTION inbox_conversation_number();

-- ─── A message moves the clock and the cases ───────────────────────────────────

-- Customer message: the conversation reopens and waits for the team, with a due
-- time; cases waiting on the customer or ready to close return to the team.
-- Team reply: the conversation stops waiting; the answered case waits on the customer.
CREATE OR REPLACE FUNCTION inbox_message_effects()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_conv "inboxConversation"%ROWTYPE;
  v_hours NUMERIC;
  v_review_days INTEGER;
  v_team TEXT[];
  v_case TEXT;
  v_actor TEXT := coalesce((SELECT auth.uid())::text, 'system');
  v_review TIMESTAMPTZ;
BEGIN
  IF NEW."isNoise" THEN
    RETURN NEW;
  END IF;
  SELECT * INTO v_conv FROM "inboxConversation"
  WHERE "id" = NEW."conversationId" AND "companyId" = NEW."companyId";
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  SELECT s."responseHours", s."reviewDays", s."teamDomains" INTO v_hours, v_review_days, v_team
  FROM "inboxSettings" s WHERE s."companyId" = NEW."companyId";
  v_hours := coalesce(v_hours, 4);
  v_review_days := coalesce(v_review_days, 3);
  v_team := coalesce(v_team, '{}');

  IF NEW."direction" = 'Inbound' AND TG_OP = 'INSERT' THEN
    UPDATE "inboxConversation" SET
      "lastMessageAt" = greatest("lastMessageAt", NEW."receivedAt"),
      "lastInboundAt" = greatest(coalesce("lastInboundAt", NEW."receivedAt"), NEW."receivedAt"),
      "waitingSince" = coalesce("waitingSince", NEW."receivedAt"),
      "responseDueAt" = coalesce("responseDueAt", inbox_business_add(NEW."companyId", NEW."receivedAt", v_hours)),
      "status" = 'Open',
      "isNoise" = FALSE,
      "closeProposedAt" = NULL, "closeProposedBy" = NULL, "closeProposedNote" = NULL,
      "closedAt" = NULL, "closedBy" = NULL
    WHERE "id" = v_conv."id" AND "companyId" = v_conv."companyId";

    UPDATE "inboxCase" SET "status" = 'Team', "closeNote" = NULL, "reviewAt" = NULL, "updatedAt" = NOW()
    WHERE "conversationId" = v_conv."id" AND "companyId" = v_conv."companyId"
      AND "status" IN ('Waiting', 'Ready');

    IF v_conv."status" = 'Closed' THEN
      UPDATE "inboxCase" SET "status" = 'Team', "closedAt" = NULL, "closedBy" = NULL, "updatedAt" = NOW()
      WHERE ("id", "companyId") = (
        SELECT k."id", k."companyId" FROM "inboxCase" k
        WHERE k."conversationId" = v_conv."id" AND k."companyId" = v_conv."companyId" AND k."status" = 'Closed'
        ORDER BY k."closedAt" DESC NULLS LAST, k."createdAt" DESC LIMIT 1
      );
      INSERT INTO "inboxEvent" ("companyId", "conversationId", "type", "data", "createdBy")
      VALUES (v_conv."companyId", v_conv."id", 'Reopened', jsonb_build_object('by', 'customer'), 'system');
    END IF;
    RETURN NEW;
  END IF;

  IF NEW."direction" = 'Outbound' AND (
       (TG_OP = 'INSERT' AND (NEW."deliveryStatus" IS NULL OR NEW."deliveryStatus" = 'Sent'))
    OR (TG_OP = 'UPDATE' AND NEW."deliveryStatus" = 'Sent' AND OLD."deliveryStatus" IS DISTINCT FROM 'Sent')
  ) THEN
    -- Mail only to the team is not an answer to the customer.
    IF v_conv."channel" = 'Email' AND cardinality(v_team) > 0 AND cardinality(NEW."toAddresses") > 0
       AND NOT EXISTS (
         SELECT 1 FROM unnest(NEW."toAddresses") a
         WHERE NOT (lower(split_part(a, '@', 2)) = ANY (SELECT lower(t) FROM unnest(v_team) t))
       ) THEN
      UPDATE "inboxConversation" SET "lastMessageAt" = greatest("lastMessageAt", NEW."receivedAt")
      WHERE "id" = v_conv."id" AND "companyId" = v_conv."companyId";
      RETURN NEW;
    END IF;

    UPDATE "inboxConversation" SET
      "lastMessageAt" = greatest("lastMessageAt", NEW."receivedAt"),
      "waitingSince" = NULL,
      "responseDueAt" = NULL,
      "attendedBy" = CASE WHEN "channel" = 'WhatsApp' AND NEW."sentBy" IS NOT NULL AND NOT NEW."byAgent"
                          THEN 'Person'::"inboxAttendedBy" ELSE "attendedBy" END
    WHERE "id" = v_conv."id" AND "companyId" = v_conv."companyId";

    v_case := NEW."caseId";
    IF v_case IS NULL THEN
      -- With one case on the team, the reply answers it; with several, none moves.
      SELECT CASE WHEN count(*) = 1 THEN min(k."id") END INTO v_case FROM "inboxCase" k
      WHERE k."conversationId" = v_conv."id" AND k."companyId" = v_conv."companyId" AND k."status" = 'Team';
    END IF;
    IF v_case IS NOT NULL THEN
      v_review := CASE WHEN v_conv."followUpDate" IS NOT NULL
                       THEN inbox_business_morning(v_conv."companyId", v_conv."followUpDate")
                       ELSE inbox_business_add(v_conv."companyId", NEW."receivedAt", v_review_days * 9) END;
      UPDATE "inboxCase" SET "status" = 'Waiting', "reviewAt" = v_review, "updatedAt" = NOW()
      WHERE "id" = v_case AND "companyId" = v_conv."companyId" AND "status" = 'Team';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "inboxMessage_effects" ON "inboxMessage";
CREATE TRIGGER "inboxMessage_effects"
  AFTER INSERT OR UPDATE OF "deliveryStatus" ON "inboxMessage"
  FOR EACH ROW EXECUTE FUNCTION inbox_message_effects();

-- ─── A conversation's state moves its cases ────────────────────────────────────

CREATE OR REPLACE FUNCTION inbox_conversation_before()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- Spam closes the conversation.
  IF NEW."isSpam" AND NOT OLD."isSpam" THEN
    NEW."status" := 'Closed';
  END IF;
  IF NEW."status" = 'Closed' AND OLD."status" <> 'Closed' THEN
    NEW."closedAt" := coalesce(NEW."closedAt", NOW());
    NEW."waitingSince" := NULL;
    NEW."responseDueAt" := NULL;
  END IF;
  IF NEW."status" = 'Open' AND OLD."status" = 'Closed' THEN
    NEW."closedAt" := NULL;
    NEW."closedBy" := NULL;
  END IF;
  -- The proposal is gone once the conversation closes or reopens.
  IF NEW."status" <> OLD."status" THEN
    NEW."closeProposedAt" := NULL;
    NEW."closeProposedBy" := NULL;
    NEW."closeProposedNote" := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "inboxConversation_before" ON "inboxConversation";
CREATE TRIGGER "inboxConversation_before"
  BEFORE UPDATE ON "inboxConversation"
  FOR EACH ROW EXECUTE FUNCTION inbox_conversation_before();

CREATE OR REPLACE FUNCTION inbox_conversation_effects()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  -- Closing the conversation closes its open cases.
  IF NEW."status" = 'Closed' AND OLD."status" <> 'Closed' THEN
    UPDATE "inboxCase" SET "status" = 'Closed', "closedAt" = NEW."closedAt", "closedBy" = NEW."closedBy",
      "reviewAt" = NULL, "updatedAt" = NOW()
    WHERE "conversationId" = NEW."id" AND "companyId" = NEW."companyId"
      AND "status" IN ('Team', 'Waiting', 'Ready');
  END IF;
  -- A close proposal puts the open cases in Ready with the delivered line; returning it brings them back.
  IF NEW."status" = 'Open' AND NEW."closeProposedAt" IS NOT NULL AND OLD."closeProposedAt" IS NULL THEN
    UPDATE "inboxCase" SET "status" = 'Ready', "closeNote" = NEW."closeProposedNote", "reviewAt" = NULL, "updatedAt" = NOW()
    WHERE "conversationId" = NEW."id" AND "companyId" = NEW."companyId" AND "status" IN ('Team', 'Waiting');
  END IF;
  IF NEW."status" = 'Open' AND NEW."closeProposedAt" IS NULL AND OLD."closeProposedAt" IS NOT NULL THEN
    UPDATE "inboxCase" SET "status" = 'Team', "closeNote" = NULL, "updatedAt" = NOW()
    WHERE "conversationId" = NEW."id" AND "companyId" = NEW."companyId" AND "status" = 'Ready';
  END IF;
  -- A follow-up day sets when the cases waiting on the customer come back.
  IF NEW."followUpDate" IS DISTINCT FROM OLD."followUpDate" AND NEW."followUpDate" IS NOT NULL THEN
    UPDATE "inboxCase" SET "reviewAt" = inbox_business_morning(NEW."companyId", NEW."followUpDate"), "updatedAt" = NOW()
    WHERE "conversationId" = NEW."id" AND "companyId" = NEW."companyId" AND "status" = 'Waiting';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "inboxConversation_effects" ON "inboxConversation";
CREATE TRIGGER "inboxConversation_effects"
  AFTER UPDATE ON "inboxConversation"
  FOR EACH ROW EXECUTE FUNCTION inbox_conversation_effects();

-- A new case gets a type's default owner when the conversation has none.
CREATE OR REPLACE FUNCTION inbox_case_route()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_owner TEXT;
BEGIN
  IF NEW."caseTypeId" IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT t."defaultAssignee" INTO v_owner FROM "inboxCaseType" t
  WHERE t."id" = NEW."caseTypeId" AND t."companyId" = NEW."companyId";
  IF v_owner IS NOT NULL THEN
    UPDATE "inboxConversation" SET "assignee" = v_owner
    WHERE "id" = NEW."conversationId" AND "companyId" = NEW."companyId" AND "assignee" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "inboxCase_route" ON "inboxCase";
CREATE TRIGGER "inboxCase_route"
  AFTER INSERT ON "inboxCase"
  FOR EACH ROW EXECUTE FUNCTION inbox_case_route();

-- Cases waiting on the customer whose review time passed return to the team.
-- Called by the inbox sweep job with the service role.
CREATE OR REPLACE FUNCTION inbox_cases_review_due()
RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'inbox_cases_review_due is for the service role' USING ERRCODE = 'insufficient_privilege';
  END IF;
  WITH moved AS (
    UPDATE "inboxCase" k SET "status" = 'Team', "reviewAt" = NULL, "updatedAt" = NOW()
    WHERE k."status" = 'Waiting' AND k."reviewAt" IS NOT NULL AND k."reviewAt" <= NOW()
    RETURNING k."id", k."companyId", k."conversationId"
  ), conv AS (
    UPDATE "inboxConversation" c SET
      "waitingSince" = coalesce(c."waitingSince", NOW()),
      "responseDueAt" = coalesce(c."responseDueAt", inbox_business_add(c."companyId", NOW(),
        coalesce((SELECT s."responseHours" FROM "inboxSettings" s WHERE s."companyId" = c."companyId"), 4)))
    FROM (SELECT DISTINCT "conversationId", "companyId" FROM moved) m
    WHERE c."id" = m."conversationId" AND c."companyId" = m."companyId" AND c."status" = 'Open'
    RETURNING c."id"
  )
  INSERT INTO "inboxEvent" ("companyId", "conversationId", "caseId", "type", "data", "createdBy")
  SELECT m."companyId", m."conversationId", m."id", 'CaseStatus', jsonb_build_object('to', 'Team', 'reason', 'review'), 'system'
  FROM moved m;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

-- Existing conversations get their numbers in creation order.
WITH numbered AS (
  SELECT "id", "companyId",
    row_number() OVER (PARTITION BY "companyId" ORDER BY "createdAt", "id") AS n
  FROM "inboxConversation" WHERE "ticketNumber" IS NULL
)
UPDATE "inboxConversation" c SET "ticketNumber" = n.n
FROM numbered n WHERE c."id" = n."id" AND c."companyId" = n."companyId";
