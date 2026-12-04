-- The inbox sweeps send each notice once: the conversation keeps the due time and
-- the follow-up day a notice already went out for. A new due time or a new
-- follow-up day is a new notice. Written only by the sweep job (service role).
ALTER TABLE "inboxConversation"
  ADD COLUMN IF NOT EXISTS "overdueNoticeFor" TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS "followUpNoticeFor" DATE;
