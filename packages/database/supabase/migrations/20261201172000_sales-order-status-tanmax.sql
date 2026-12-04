-- Tanmax Pedidos: the production states of a sales order, next to Carbon's own.
-- Enum additions live alone: ADD VALUE cannot be used in the same transaction as the value.
-- Mapping: confirmado=Confirmed, en_medicion=Measuring, medido=Measured,
-- en_produccion=In Production, listo=Ready, instalado=Installed, facturado=Invoiced, cancelado=Cancelled.

ALTER TYPE "salesOrderStatus" ADD VALUE IF NOT EXISTS 'Measuring';
ALTER TYPE "salesOrderStatus" ADD VALUE IF NOT EXISTS 'Measured';
ALTER TYPE "salesOrderStatus" ADD VALUE IF NOT EXISTS 'In Production';
ALTER TYPE "salesOrderStatus" ADD VALUE IF NOT EXISTS 'Ready';
ALTER TYPE "salesOrderStatus" ADD VALUE IF NOT EXISTS 'Installed';
