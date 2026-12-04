-- Two people never edit one quote at the same time (COT-A5): whoever opens it
-- holds it for 5 minutes after the last sign of life, then anyone may take it.
CREATE TABLE IF NOT EXISTS "quoteEditLock" (
    "quoteId" TEXT NOT NULL REFERENCES "quote"("id") ON DELETE CASCADE,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "claimedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "createdBy" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
    "updatedAt" TIMESTAMP WITH TIME ZONE,

    PRIMARY KEY ("quoteId"),
    FOREIGN KEY ("companyId") REFERENCES "company"("id") ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS "quoteEditLock_companyId_idx" ON "quoteEditLock" ("companyId");
CREATE INDEX IF NOT EXISTS "quoteEditLock_userId_idx" ON "quoteEditLock" ("userId");

ALTER TABLE "quoteEditLock" ENABLE ROW LEVEL SECURITY;

-- Takes or renews the lock and says who holds it. One statement, so two people
-- asking at once cannot both win.
CREATE OR REPLACE FUNCTION claim_quote_edit(
  p_quote_id TEXT, p_company_id TEXT, p_user_id TEXT
)
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_holder TEXT;
BEGIN
  INSERT INTO "quoteEditLock" ("quoteId", "companyId", "userId", "createdBy")
  SELECT q."id", q."companyId", p_user_id, p_user_id FROM "quote" q
   WHERE q."id" = p_quote_id AND q."companyId" = p_company_id
  ON CONFLICT ("quoteId") DO UPDATE
     SET "userId" = EXCLUDED."userId", "claimedAt" = NOW(),
         "updatedBy" = EXCLUDED."userId", "updatedAt" = NOW()
   WHERE "quoteEditLock"."userId" = EXCLUDED."userId"
      OR "quoteEditLock"."claimedAt" < NOW() - INTERVAL '5 minutes'
  RETURNING "userId" INTO v_holder;
  IF v_holder IS NULL THEN
    SELECT "userId" INTO v_holder FROM "quoteEditLock"
     WHERE "quoteId" = p_quote_id AND "companyId" = p_company_id;
  END IF;
  RETURN v_holder;
END;
$$;

REVOKE ALL ON FUNCTION claim_quote_edit(TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION claim_quote_edit(TEXT, TEXT, TEXT) TO service_role;
