-- Tanmax's quote folio (COT-001001...), one sequence per company. It is taken
-- once, when the quote is approved and sent, so a draft never consumes one.
-- get_next_sequence returns next + step, so next 1000 issues COT-001001 first.
INSERT INTO "sequence" ("table", "name", "prefix", "suffix", "next", "size", "step", "companyId")
SELECT
  'quoteFolio',
  'Quote Folio',
  'COT-',
  NULL,
  1000,
  6,
  1,
  "id"
FROM "company"
ON CONFLICT DO NOTHING;
