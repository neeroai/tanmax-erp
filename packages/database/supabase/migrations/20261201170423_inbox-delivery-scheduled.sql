-- Inbox: a reply waits a few seconds before it leaves so the sender can undo it.
-- Enum additions live alone: ADD VALUE cannot be used in the same transaction as the value.

ALTER TYPE "inboxDeliveryStatus" ADD VALUE IF NOT EXISTS 'Scheduled';
ALTER TYPE "inboxDeliveryStatus" ADD VALUE IF NOT EXISTS 'Cancelled';
