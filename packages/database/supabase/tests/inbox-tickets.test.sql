-- Run from the repository root against an existing local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 -f packages/database/supabase/tests/inbox-tickets.test.sql
-- The conversation is the ticket: one clock, one owner, and its cases follow it.
-- All fixtures are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  grp text; co text; other_co text;
  owner_id text := gen_random_uuid()::text;
  conv text; conv2 text; conv3 text; k1 text; k2 text; ktype text;
  n1 int; n2 int; n_other int;
  due timestamptz; st text; st2 text; ws timestamptz; moved int;
BEGIN
  INSERT INTO "companyGroup" (name,"createdBy") VALUES ('Inbox tickets '||id(),'system') RETURNING id INTO grp;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox tickets A',grp,'MXN','America/Mexico_City') RETURNING id INTO co;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox tickets B',grp,'MXN','America/Mexico_City') RETURNING id INTO other_co;
  INSERT INTO "user" (id,email) VALUES (owner_id, owner_id||'@inbox-tickets.invalid');
  INSERT INTO "inboxSettings" ("companyId","teamDomains") VALUES (co, '{equipo.example}');
  INSERT INTO "inboxHoliday" ("companyId","date","name","createdBy") VALUES (co,'2026-12-25','Navidad','system');

  -- The clock runs in business hours: Friday 17:00 + 4 h is Monday 12:00 (Mexico City).
  due := inbox_business_add(co, '2026-12-04 17:00 America/Mexico_City', 4);
  ASSERT due = '2026-12-07 12:00 America/Mexico_City'::timestamptz, format('Friday 17:00 + 4h gave %s', due);
  -- Before opening it starts at 09:00; a holiday does not count.
  due := inbox_business_add(co, '2026-12-24 07:00 America/Mexico_City', 10);
  ASSERT due = '2026-12-28 10:00 America/Mexico_City'::timestamptz, format('Thursday 07:00 + 10h over Christmas gave %s', due);
  RAISE NOTICE 'PASS the clock counts business hours, weekends and holidays out';

  -- Ticket numbers run per company.
  INSERT INTO "inboxConversation" ("companyId",channel,subject,"createdBy") VALUES (co,'Email','Persianas sala','system') RETURNING id, "ticketNumber" INTO conv, n1;
  INSERT INTO "inboxConversation" ("companyId",channel,subject,"createdBy") VALUES (co,'WhatsApp','Instalación','system') RETURNING id, "ticketNumber" INTO conv2, n2;
  INSERT INTO "inboxConversation" ("companyId",channel,subject,"createdBy") VALUES (other_co,'Email','Otro','system') RETURNING "ticketNumber" INTO n_other;
  ASSERT n2 = n1 + 1, format('Numbers %s then %s', n1, n2);
  ASSERT n_other = 1, format('Another company starts at 1, got %s', n_other);
  RAISE NOTICE 'PASS each company numbers its own tickets';

  -- A customer message makes the team owe an answer, with a due time.
  INSERT INTO "inboxCase" ("companyId","conversationId","title","createdBy") VALUES (co,conv,'Cotizar persianas','system') RETURNING id INTO k1;
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","receivedAt","createdBy")
    VALUES (co,conv,'Inbound','m1','2026-12-04 17:00 America/Mexico_City','system');
  SELECT "waitingSince","responseDueAt" INTO ws, due FROM "inboxConversation" WHERE id = conv;
  ASSERT ws = '2026-12-04 17:00 America/Mexico_City'::timestamptz, 'waitingSince is the first unanswered message';
  ASSERT due = '2026-12-07 12:00 America/Mexico_City'::timestamptz, format('responseDueAt %s', due);

  -- Mail only to the team is not an answer.
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","toAddresses","createdBy")
    VALUES (co,conv,'Outbound','m2','{ana@equipo.example}','system');
  ASSERT (SELECT "waitingSince" FROM "inboxConversation" WHERE id = conv) IS NOT NULL, 'A mail only to the team cleared the wait';

  -- A team reply answers it: the conversation stops waiting, the one team case waits on the customer.
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","toAddresses","createdBy")
    VALUES (co,conv,'Outbound','m3','{cliente@example.com}','system');
  SELECT "waitingSince","responseDueAt" INTO ws, due FROM "inboxConversation" WHERE id = conv;
  ASSERT ws IS NULL AND due IS NULL, 'A reply clears the wait and the due time';
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  ASSERT st = 'Waiting', format('The answered case is %s', st);
  ASSERT (SELECT "reviewAt" FROM "inboxCase" WHERE id = k1) IS NOT NULL, 'A waiting case has a review time';

  -- A reply that is only scheduled answers nothing until it is sent.
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
    VALUES (co,conv,'Inbound','m4','system');
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  ASSERT st = 'Team', format('A customer message returns the case to the team, got %s', st);
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","deliveryStatus","toAddresses","createdBy")
    VALUES (co,conv,'Outbound','m5','Scheduled','{cliente@example.com}','system');
  ASSERT (SELECT "waitingSince" FROM "inboxConversation" WHERE id = conv) IS NOT NULL, 'A scheduled reply answered before it left';
  UPDATE "inboxMessage" SET "deliveryStatus" = 'Sent' WHERE "dedupeKey" = 'm5' AND "companyId" = co;
  ASSERT (SELECT "waitingSince" FROM "inboxConversation" WHERE id = conv) IS NULL, 'A sent reply clears the wait';
  RAISE NOTICE 'PASS a customer message opens the clock and a sent reply stops it';

  -- With two cases on the team, a reply that names none moves neither.
  INSERT INTO "inboxCase" ("companyId","conversationId","title","createdBy") VALUES (co,conv2,'A','system') RETURNING id INTO k1;
  INSERT INTO "inboxCase" ("companyId","conversationId","title","createdBy") VALUES (co,conv2,'B','system') RETURNING id INTO k2;
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy") VALUES (co,conv2,'Outbound','w1','system');
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  SELECT status::text INTO st2 FROM "inboxCase" WHERE id = k2;
  ASSERT st = 'Team' AND st2 = 'Team', format('Two team cases moved: %s, %s', st, st2);
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","caseId","createdBy") VALUES (co,conv2,'Outbound','w2',k2,'system');
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  SELECT status::text INTO st2 FROM "inboxCase" WHERE id = k2;
  ASSERT st = 'Team' AND st2 = 'Waiting', format('The named case should move alone: %s, %s', st, st2);
  RAISE NOTICE 'PASS a reply moves only the case it answers';

  -- A close proposal needs the delivered line and puts the open cases in Ready.
  BEGIN
    UPDATE "inboxConversation" SET "closeProposedAt" = NOW(), "closeProposedBy" = owner_id, "closeProposedNote" = '' WHERE id = conv2;
    RAISE EXCEPTION 'A close was proposed without saying what was delivered';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE "inboxConversation" SET "closeProposedAt" = NOW(), "closeProposedBy" = owner_id, "closeProposedNote" = 'Se envió la cotización' WHERE id = conv2;
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  ASSERT st = 'Ready', format('A proposal puts cases in Ready, got %s', st);
  UPDATE "inboxConversation" SET "closeProposedAt" = NULL, "closeProposedBy" = NULL, "closeProposedNote" = NULL WHERE id = conv2;
  SELECT status::text INTO st FROM "inboxCase" WHERE id = k1;
  ASSERT st = 'Team', format('A returned proposal brings cases back, got %s', st);
  RAISE NOTICE 'PASS a close proposal carries what was delivered';

  -- Closing closes the open cases; a customer message reopens it and its last case.
  UPDATE "inboxConversation" SET status = 'Closed', "closedBy" = owner_id WHERE id = conv2;
  ASSERT (SELECT count(*) FROM "inboxCase" WHERE "conversationId" = conv2 AND status <> 'Closed') = 0, 'Closing left a case open';
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy") VALUES (co,conv2,'Inbound','w3','system');
  SELECT status::text INTO st FROM "inboxConversation" WHERE id = conv2;
  ASSERT st = 'Open', 'A customer message reopens the conversation';
  ASSERT (SELECT count(*) FROM "inboxCase" WHERE "conversationId" = conv2 AND status = 'Team') = 1, 'One case reopens with it';
  ASSERT EXISTS (SELECT 1 FROM "inboxEvent" WHERE "conversationId" = conv2 AND type = 'Reopened'), 'The reopen is in the history';
  RAISE NOTICE 'PASS closing and reopening move the cases with the conversation';

  -- Spam closes the conversation.
  INSERT INTO "inboxConversation" ("companyId",channel,"createdBy") VALUES (co,'Email','system') RETURNING id INTO conv3;
  UPDATE "inboxConversation" SET "isSpam" = TRUE WHERE id = conv3;
  ASSERT (SELECT status FROM "inboxConversation" WHERE id = conv3) = 'Closed', 'Spam leaves the conversation open';
  RAISE NOTICE 'PASS spam closes the conversation';

  -- A case type with an owner gives an unowned conversation its owner.
  INSERT INTO "inboxCaseType" ("companyId",name,"defaultAssignee","createdBy") VALUES (co,'Garantía',owner_id,'system') RETURNING id INTO ktype;
  INSERT INTO "inboxCase" ("companyId","conversationId","caseTypeId","createdBy") VALUES (co,conv,ktype,'system');
  ASSERT (SELECT assignee FROM "inboxConversation" WHERE id = conv) = owner_id, 'The type owner was not applied';
  RAISE NOTICE 'PASS a case type routes an unowned conversation';

  -- A case waiting past its review time returns to the team and the clock opens again.
  UPDATE "inboxCase" SET status = 'Waiting', "reviewAt" = NOW() - interval '1 minute' WHERE id = k1;
  UPDATE "inboxConversation" SET "waitingSince" = NULL, "responseDueAt" = NULL WHERE id = conv2;
  moved := inbox_cases_review_due();
  ASSERT moved >= 1, 'The review sweep moved nothing';
  ASSERT (SELECT status FROM "inboxCase" WHERE id = k1) = 'Team', 'The case did not come back';
  ASSERT (SELECT "responseDueAt" FROM "inboxConversation" WHERE id = conv2) IS NOT NULL, 'The conversation has no due time';
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM inbox_cases_review_due();
    RAISE EXCEPTION 'A signed-in person ran the review sweep';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RESET ROLE;
  RAISE NOTICE 'PASS overdue reviews return to the team, and only the system runs the sweep';

  -- A person's reply takes an Instagram or Messenger chat from the agent; the agent's own does not.
  FOREACH st IN ARRAY ARRAY['Instagram','Messenger'] LOOP
    INSERT INTO "inboxConversation" ("companyId",channel,account,"contactExternalId","attendedBy","createdBy")
      VALUES (co,st::"inboxChannel",'acc','person-1','Agent','system') RETURNING id INTO conv3;
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","toAddresses","byAgent","deliveryStatus","createdBy")
      VALUES (co,conv3,'Outbound','agent:'||st,'{person-1}',true,'Sent','system');
    ASSERT (SELECT "attendedBy" FROM "inboxConversation" WHERE id = conv3) = 'Agent', st||': the agent lost its own chat';
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","toAddresses","sentBy","deliveryStatus","createdBy")
      VALUES (co,conv3,'Outbound','person:'||st,'{person-1}',owner_id,'Sent','system');
    ASSERT (SELECT "attendedBy" FROM "inboxConversation" WHERE id = conv3) = 'Person', st||': a person did not take the chat';
  END LOOP;
  RAISE NOTICE 'PASS a person''s reply takes an Instagram or Messenger chat';
END
$proof$;

ROLLBACK;
