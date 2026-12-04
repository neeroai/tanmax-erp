-- Inbox hardening: store outbound WhatsApp templates on messages and keep spam conversations closed on new inbound messages.

ALTER TABLE "inboxMessage" ADD COLUMN IF NOT EXISTS "template" JSONB;

-- Forked from 20261202140409_inbox-social-contact.sql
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
    IF v_conv."isSpam" THEN
      UPDATE "inboxConversation" SET
        "lastMessageAt" = greatest("lastMessageAt", NEW."receivedAt"),
        "lastInboundAt" = greatest(coalesce("lastInboundAt", NEW."receivedAt"), NEW."receivedAt")
      WHERE "id" = v_conv."id" AND "companyId" = v_conv."companyId";
      RETURN NEW;
    END IF;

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
      "attendedBy" = CASE WHEN "channel" IN ('WhatsApp', 'Instagram', 'Messenger') AND NEW."sentBy" IS NOT NULL AND NOT NEW."byAgent"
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
