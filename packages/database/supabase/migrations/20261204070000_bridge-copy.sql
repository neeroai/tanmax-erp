-- One-way bridge, receiving side (decision d13, Javier 2026-12-04; register
-- PLA-F13). Another system that still writes its own tables (tanmax.ai first)
-- records every change in its bridge_outbox, numbered in order; the server reads
-- that list and hands it here in batches. Each change lands once: the cursor
-- skips what already landed, and a row only takes a change newer than its own.
-- These rows are a copy to read from while each module moves; nothing writes
-- them back. Only the server writes them (serviceOnly in the authz manifest).

CREATE TABLE IF NOT EXISTS "bridgeRow" (
  "id" TEXT NOT NULL DEFAULT id('brr'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "source" TEXT NOT NULL CHECK ("source" <> ''),
  "tableName" TEXT NOT NULL CHECK ("tableName" <> ''),
  "rowKey" JSONB NOT NULL,
  "row" JSONB,
  "deleted" BOOLEAN NOT NULL DEFAULT false,
  "seq" BIGINT NOT NULL,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "bridgeRow_key"
  ON "bridgeRow" ("companyId", "source", "tableName", "rowKey");
CREATE INDEX IF NOT EXISTS "bridgeRow_createdBy_idx" ON "bridgeRow" ("createdBy");
CREATE INDEX IF NOT EXISTS "bridgeRow_updatedBy_idx" ON "bridgeRow" ("updatedBy");
ALTER TABLE "bridgeRow" ENABLE ROW LEVEL SECURITY;

-- The last change of each source that landed, per company.
CREATE TABLE IF NOT EXISTS "bridgeCursor" (
  "id" TEXT NOT NULL DEFAULT id('brc'),
  "companyId" TEXT NOT NULL REFERENCES "company"("id") ON DELETE CASCADE,
  "source" TEXT NOT NULL CHECK ("source" <> ''),
  "lastSeq" BIGINT NOT NULL DEFAULT 0,
  "createdBy" TEXT NOT NULL DEFAULT 'system' REFERENCES "user"("id") ON DELETE RESTRICT,
  "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedBy" TEXT REFERENCES "user"("id") ON DELETE SET NULL,
  "updatedAt" TIMESTAMP WITH TIME ZONE,
  PRIMARY KEY ("id", "companyId")
);
CREATE UNIQUE INDEX IF NOT EXISTS "bridgeCursor_source_key" ON "bridgeCursor" ("companyId", "source");
CREATE INDEX IF NOT EXISTS "bridgeCursor_createdBy_idx" ON "bridgeCursor" ("createdBy");
CREATE INDEX IF NOT EXISTS "bridgeCursor_updatedBy_idx" ON "bridgeCursor" ("updatedBy");
ALTER TABLE "bridgeCursor" ENABLE ROW LEVEL SECURITY;

-- Lands one batch of changes, in order, and returns the new cursor. A batch is
-- a JSON array of {seq, table, op (I, U, D or T), pk, row}. Safe to repeat.
CREATE OR REPLACE FUNCTION public.bridge_apply(p_company_id TEXT, p_source TEXT, p_batch JSONB)
RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_cursor BIGINT;
  e RECORD;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'bridge_apply is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF jsonb_typeof(p_batch) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A bridge batch is a JSON array' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  INSERT INTO "bridgeCursor" ("companyId", "source") VALUES (p_company_id, p_source)
    ON CONFLICT ("companyId", "source") DO NOTHING;
  SELECT "lastSeq" INTO v_cursor FROM "bridgeCursor"
    WHERE "companyId" = p_company_id AND "source" = p_source FOR UPDATE;

  FOR e IN
    SELECT * FROM jsonb_to_recordset(p_batch)
      AS x("seq" BIGINT, "table" TEXT, "op" TEXT, "pk" JSONB, "row" JSONB)
    ORDER BY x."seq"
  LOOP
    IF e."seq" IS NULL OR e."table" IS NULL OR e."op" NOT IN ('I', 'U', 'D', 'T')
       OR (e."op" <> 'T' AND e."pk" IS NULL) THEN
      RAISE EXCEPTION 'Malformed bridge change: %', row_to_json(e) USING ERRCODE = 'invalid_parameter_value';
    END IF;
    CONTINUE WHEN e."seq" <= v_cursor;

    IF e."op" = 'T' THEN
      UPDATE "bridgeRow" SET "deleted" = true, "row" = NULL, "seq" = e."seq", "updatedAt" = now()
        WHERE "companyId" = p_company_id AND "source" = p_source AND "tableName" = e."table"
          AND "seq" < e."seq";
    ELSE
      INSERT INTO "bridgeRow" ("companyId", "source", "tableName", "rowKey", "row", "deleted", "seq")
        VALUES (p_company_id, p_source, e."table", e."pk",
          CASE WHEN e."op" = 'D' THEN NULL ELSE e."row" END, e."op" = 'D', e."seq")
        ON CONFLICT ("companyId", "source", "tableName", "rowKey") DO UPDATE
          SET "row" = excluded."row", "deleted" = excluded."deleted",
              "seq" = excluded."seq", "updatedAt" = now()
          WHERE "bridgeRow"."seq" < excluded."seq";
    END IF;
    v_cursor := e."seq";
  END LOOP;

  UPDATE "bridgeCursor" SET "lastSeq" = v_cursor, "updatedAt" = now()
    WHERE "companyId" = p_company_id AND "source" = p_source;
  RETURN v_cursor;
END;
$$;

REVOKE ALL ON FUNCTION public.bridge_apply(TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bridge_apply(TEXT, TEXT, JSONB) TO service_role;
