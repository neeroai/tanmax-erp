-- A new enum value cannot be used in the transaction that adds it, so the type
-- of the visit's authorization has its own migration.
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'serviceVisit';
