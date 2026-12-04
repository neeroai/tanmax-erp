-- The three ordered authorizations of a sales order and its cancellation are
-- approval documents. Values alone: a new enum value cannot be used in the
-- transaction that adds it.
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'salesOrderSupply';
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'salesOrderProduction';
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'salesOrderDelivery';
ALTER TYPE "approvalDocumentType" ADD VALUE IF NOT EXISTS 'salesOrderCancellation';
