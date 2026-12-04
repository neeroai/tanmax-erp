-- Run from the repository root against an existing local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 -f packages/database/supabase/tests/inbox-agent.test.sql
-- The WhatsApp agent: one turn per customer message, one profile per account, one contact per number.
-- All fixtures are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  grp text; co text; other_co text; acc text; conv text; msg text; att text;
  n int; refused boolean;
BEGIN
  INSERT INTO "companyGroup" (name,"createdBy") VALUES ('Inbox agent '||id(),'system') RETURNING id INTO grp;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox agent A',grp,'MXN','America/Mexico_City') RETURNING id INTO co;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox agent B',grp,'MXN','America/Mexico_City') RETURNING id INTO other_co;
  INSERT INTO "inboxAccount" ("companyId",channel,address,label,"createdBy")
    VALUES (co,'WhatsApp','100','Ventas','system') RETURNING id INTO acc;
  INSERT INTO "inboxConversation" ("companyId",channel,account,"contactPhone","createdBy")
    VALUES (co,'WhatsApp','100','5215500000001','system') RETURNING id INTO conv;
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
    VALUES (co,conv,'Inbound','wa:1','system') RETURNING id INTO msg;

  -- One turn per message: a second run of the same message finds it taken.
  INSERT INTO "inboxAgentTurn" ("companyId","conversationId","messageId") VALUES (co,conv,msg);
  INSERT INTO "inboxAgentTurn" ("companyId","conversationId","messageId") VALUES (co,conv,msg)
    ON CONFLICT ("companyId","messageId") DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 0, 'A message got a second turn';
  RAISE NOTICE 'PASS a message gets one turn';

  -- A turn cannot point at another company's message.
  refused := false;
  BEGIN
    INSERT INTO "inboxAgentTurn" ("companyId","conversationId","messageId") VALUES (other_co,conv,msg);
  EXCEPTION WHEN foreign_key_violation THEN refused := true;
  END;
  ASSERT refused, 'A turn crossed companies';
  RAISE NOTICE 'PASS a turn stays in its company';

  -- One profile per account, and only for an account of the same company.
  INSERT INTO "inboxAgentProfile" ("companyId","accountId","createdBy") VALUES (co,acc,'system');
  refused := false;
  BEGIN
    INSERT INTO "inboxAgentProfile" ("companyId","accountId","createdBy") VALUES (co,acc,'system');
  EXCEPTION WHEN unique_violation THEN refused := true;
  END;
  ASSERT refused, 'An account got two profiles';
  refused := false;
  BEGIN
    INSERT INTO "inboxAgentProfile" ("companyId","accountId","createdBy") VALUES (other_co,acc,'system');
  EXCEPTION WHEN foreign_key_violation THEN refused := true;
  END;
  ASSERT refused, 'A profile used another company''s account';
  RAISE NOTICE 'PASS one profile per account, inside its company';

  -- A menu option stays in its company, and WhatsApp's limits and https links are enforced.
  INSERT INTO "inboxAgentOption" ("companyId","accountId",title,url,"createdBy")
    VALUES (co,acc,'Cotizar','https://x.example','system');
  refused := false;
  BEGIN
    INSERT INTO "inboxAgentOption" ("companyId","accountId",title,"createdBy") VALUES (other_co,acc,'Cotizar','system');
  EXCEPTION WHEN foreign_key_violation THEN refused := true;
  END;
  ASSERT refused, 'An option used another company''s account';
  refused := false;
  BEGIN
    INSERT INTO "inboxAgentOption" ("companyId","accountId",title,url,"createdBy")
      VALUES (co,acc,'Cotizar','http://x.example','system');
  EXCEPTION WHEN check_violation THEN refused := true;
  END;
  ASSERT refused, 'An option took a link that is not https';
  RAISE NOTICE 'PASS an option stays in its company and opens https only';

  -- The answer to a survey is noise: it neither reopens the ticket nor starts its clock.
  UPDATE "inboxConversation" SET status = 'Closed' WHERE id = conv AND "companyId" = co;
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","isNoise","replyOptionId","createdBy")
    VALUES (co,conv,'Inbound','wa:survey',TRUE,'survey:'||conv||':Good','system');
  ASSERT (SELECT status = 'Closed' AND "waitingSince" IS NULL FROM "inboxConversation" WHERE id = conv), 'A survey answer reopened the ticket';
  RAISE NOTICE 'PASS a survey answer leaves the ticket closed';

  -- A contact is one per number and account, and keeps its opt-out.
  INSERT INTO "inboxContact" ("companyId",account,phone,"optOutAt") VALUES (co,'100','5215500000001',NOW());
  INSERT INTO "inboxContact" ("companyId",account,phone) VALUES (co,'100','5215500000001')
    ON CONFLICT ("companyId",account,phone) DO NOTHING;
  ASSERT (SELECT "optOutAt" FROM "inboxContact" WHERE "companyId" = co AND phone = '5215500000001') IS NOT NULL,
    'The opt-out was lost';
  INSERT INTO "inboxContact" ("companyId",account,phone) VALUES (other_co,'100','5215500000001');
  RAISE NOTICE 'PASS one contact per number and account, per company';

  -- A voice note takes at most two attempts, and none once it has text.
  INSERT INTO "inboxAttachment" ("companyId","messageId",name,"contentType","createdBy")
    VALUES (co,msg,'nota.ogg','audio/ogg','system') RETURNING id INTO att;
  ASSERT inbox_transcript_attempt(co, att, 2) = 1, 'First attempt';
  ASSERT inbox_transcript_attempt(co, att, 2) = 2, 'Second attempt';
  ASSERT inbox_transcript_attempt(co, att, 2) = 0, 'A third attempt was allowed';
  UPDATE "inboxAttachment" SET "transcriptAttempts" = 0, transcript = 'Hola' WHERE id = att;
  ASSERT inbox_transcript_attempt(co, att, 2) = 0, 'A transcribed note was attempted again';
  ASSERT inbox_transcript_attempt(other_co, att, 2) = 0, 'Another company took an attempt';
  RAISE NOTICE 'PASS a voice note takes at most two attempts';
END
$proof$;
ROLLBACK;
