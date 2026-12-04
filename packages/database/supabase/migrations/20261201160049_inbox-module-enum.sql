-- Inbox: its own permission module, so each role decides who reads and answers the
-- company's conversations apart from Sales.
-- Enum additions live alone: ADD VALUE cannot be used in the same transaction as the value.

ALTER TYPE "module" ADD VALUE IF NOT EXISTS 'Inbox';
