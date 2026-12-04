-- Discarding a quote is an approval document: the executive asks with a reason
-- and the approver decides. Alone: a new enum value cannot be used in the
-- transaction that adds it.
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'quoteDiscard';
