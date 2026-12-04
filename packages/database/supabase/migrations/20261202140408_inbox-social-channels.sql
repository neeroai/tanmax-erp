-- Inbox: Instagram and Messenger conversations.
-- Enum additions live alone: ADD VALUE cannot be used in the same transaction as the value.

ALTER TYPE "inboxChannel" ADD VALUE IF NOT EXISTS 'Instagram';
ALTER TYPE "inboxChannel" ADD VALUE IF NOT EXISTS 'Messenger';
