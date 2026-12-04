-- Run from the repository root against an existing local database:
-- pnpm exec tsx scripts/run-local-accounting-check.ts psql -X -v ON_ERROR_STOP=1 -f packages/database/supabase/tests/inbox-tenant.test.sql
-- The inbox tables keep each company's conversations to itself, and a message or an
-- attachment cannot exist without its parent in the same company.
-- All fixtures and role changes are confined to the rolled-back transaction.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL statement_timeout = '30s';

DO $proof$
DECLARE
  group_a text; group_b text; company_a text; company_b text;
  viewer text := gen_random_uuid()::text;
  other text := gen_random_uuid()::text;
  conv_a text; conv_b text; msg_a text; seen int;
BEGIN
  INSERT INTO "companyGroup" (name,"createdBy") VALUES ('Inbox tenant A '||id(),'system') RETURNING id INTO group_a;
  INSERT INTO "companyGroup" (name,"createdBy") VALUES ('Inbox tenant B '||id(),'system') RETURNING id INTO group_b;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox tenant A',group_a,'MXN','America/Mexico_City') RETURNING id INTO company_a;
  INSERT INTO company (name,"companyGroupId","baseCurrencyCode",timezone)
    VALUES ('Inbox tenant B',group_b,'MXN','America/Mexico_City') RETURNING id INTO company_b;

  INSERT INTO "user" (id,email) VALUES (viewer, viewer||'@inbox-tenant.invalid'), (other, other||'@inbox-tenant.invalid');
  -- The viewer works in both companies but holds the Inbox only in A, and only to view.
  INSERT INTO "userToCompany" ("userId","companyId",role)
    VALUES (viewer,company_a,'employee'),(viewer,company_b,'employee'),(other,company_a,'employee');
  INSERT INTO permission ("companyId","userId",module,level,"createdBy") VALUES
    (company_a, viewer, 'Inbox', 'View', 'system'),
    (company_b, viewer, 'Inbox', 'None', 'system');

  INSERT INTO "inboxConversation" ("companyId",channel,subject,"createdBy")
    VALUES (company_a,'Email','Cotización de persianas','system') RETURNING id INTO conv_a;
  INSERT INTO "inboxConversation" ("companyId",channel,subject,"createdBy")
    VALUES (company_b,'WhatsApp','Instalación','system') RETURNING id INTO conv_b;
  INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
    VALUES (company_a,conv_a,'Inbound','msg-a-1','system') RETURNING id INTO msg_a;

  -- A message, and an attachment, need their parent in the same company.
  BEGIN
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
      VALUES (company_a,'no-such-conversation','Inbound','msg-orphan','system');
    RAISE EXCEPTION 'A message without a conversation was stored';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
      VALUES (company_b,conv_a,'Inbound','msg-cross','system');
    RAISE EXCEPTION 'A message joined a conversation of another company';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO "inboxAttachment" ("companyId","messageId",name,"createdBy")
      VALUES (company_b,msg_a,'plano.pdf','system');
    RAISE EXCEPTION 'An attachment joined a message of another company';
  EXCEPTION WHEN foreign_key_violation THEN NULL;
  END;
  -- The same message twice in one company is one row (a retried webhook).
  BEGIN
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","createdBy")
      VALUES (company_a,conv_a,'Inbound','msg-a-1','system');
    RAISE EXCEPTION 'The same message was stored twice';
  EXCEPTION WHEN unique_violation THEN NULL;
  END;
  -- Only a reply sent from the inbox carries a delivery status.
  BEGIN
    INSERT INTO "inboxMessage" ("companyId","conversationId",direction,"dedupeKey","deliveryStatus","createdBy")
      VALUES (company_a,conv_a,'Inbound','msg-a-2','Sent','system');
    RAISE EXCEPTION 'An inbound message carried a delivery status';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  RAISE NOTICE 'PASS messages and attachments need their parent in the same company';

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',viewer,'role','authenticated')::text,true);
  SET LOCAL ROLE authenticated;

  SELECT count(*) INTO seen FROM "inboxConversation" WHERE id IN (conv_a, conv_b);
  ASSERT seen = 1, format('The viewer sees only the conversation of the company where they hold the Inbox (saw %s)', seen);
  SELECT count(*) INTO seen FROM "inboxConversation" WHERE id = conv_b;
  ASSERT seen = 0, 'A conversation of a company where the viewer has no Inbox access is hidden';
  SELECT count(*) INTO seen FROM "inboxMessage" WHERE id = msg_a;
  ASSERT seen = 1, 'The viewer reads the messages of a conversation they can see';
  RAISE NOTICE 'PASS a company reads only its own conversations';

  BEGIN
    INSERT INTO "inboxConversation" ("companyId",channel,"createdBy") VALUES (company_a,'Email',viewer);
    RAISE EXCEPTION 'A View grant created a conversation';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS View does not write conversations';

  -- Read marks are each person's own: a viewer marks a conversation read for themselves only.
  INSERT INTO "inboxRead" ("companyId","conversationId","userId") VALUES (company_a,conv_a,viewer);
  BEGIN
    INSERT INTO "inboxRead" ("companyId","conversationId","userId") VALUES (company_a,conv_a,other);
    RAISE EXCEPTION 'A viewer marked a conversation read for someone else';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  RAISE NOTICE 'PASS read marks belong to their person';
  RESET ROLE;
END
$proof$;

ROLLBACK;
