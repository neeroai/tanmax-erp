-- Tanmax orders are numbered PED-###### (PED-A10). A company that chose its own
-- prefix keeps it.
UPDATE "sequence" SET "prefix" = 'PED-'
 WHERE "table" = 'salesOrder' AND "prefix" IN ('SO', 'SO-');
