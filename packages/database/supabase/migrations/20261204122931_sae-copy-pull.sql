-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- The SAE copy (public.sae_espejo, filled by NeeroSync) lives in the same
-- database as Carbon, so the pull scripts/sae-inbound-pull.ts ran from outside
-- becomes one function the scheduled job sae-copy-pull (Inngest) calls.
-- Each call lands the rows changed after the source's cursor, in batches, and
-- moves the cursor in the same transaction: a failed call leaves the cursor
-- where it was and the next one repeats it (sae_inbound_apply never takes an
-- older version over a newer one).
--
-- actualizado_at is the copy's now() at write time, so a row written by a
-- transaction still open when the cursor passes it would be skipped for good.
-- The pull only reads rows older than p_lag, longer than any copy write.

ALTER TABLE "saeSource" ADD COLUMN IF NOT EXISTS "copyCursor" JSONB;
COMMENT ON COLUMN "saeSource"."copyCursor" IS
  'Last sae_espejo row sae_pull_from_copy landed: {"at", "tabla", "llave"}. NULL = from the start.';

CREATE OR REPLACE FUNCTION public.sae_pull_from_copy(
  p_company_id TEXT,
  p_source_id TEXT,
  p_tables TEXT[],
  p_max_rows INTEGER DEFAULT 20000,
  p_batch INTEGER DEFAULT 1000,
  p_lag INTERVAL DEFAULT '10 minutes'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_cursor JSONB;
  v_at TIMESTAMPTZ;
  v_tabla TEXT;
  v_llave TEXT;
  v_until TIMESTAMPTZ := now() - p_lag;
  v_read INTEGER := 0;
  v_landed INTEGER := 0;
  v_without_key INTEGER := 0;
  v_rows INTEGER;
  v_blank INTEGER;
  v_batch JSONB;
  v_last JSONB;
BEGIN
  IF current_setting('role', true) IN ('anon', 'authenticated') THEN
    RAISE EXCEPTION 'sae_pull_from_copy is server only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_tables IS NULL OR cardinality(p_tables) = 0 THEN
    RAISE EXCEPTION 'sae_pull_from_copy needs the SAE tables to read' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- Lock, then read the cursor: a second call for the source waits and starts
  -- from the cursor the first one left.
  SELECT "copyCursor" INTO v_cursor FROM "saeSource"
   WHERE id = p_source_id AND "companyId" = p_company_id AND active
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SAE source % is not an active source of company %', p_source_id, p_company_id
      USING ERRCODE = 'no_data_found';
  END IF;
  v_at := COALESCE((v_cursor->>'at')::timestamptz, '-infinity'::timestamptz);
  v_tabla := COALESCE(v_cursor->>'tabla', '');
  v_llave := COALESCE(v_cursor->>'llave', '');

  WHILE v_read < p_max_rows LOOP
    -- Page on the narrow key first (actualizado_at index + incremental sort),
    -- then join the payloads of that page only.
    WITH page AS (
      SELECT e.tabla, e.llave, e.actualizado_at
        FROM public.sae_espejo e
       WHERE e.tabla = ANY (p_tables)
         AND e.actualizado_at >= v_at
         AND e.actualizado_at < v_until
         AND (e.actualizado_at, e.tabla, e.llave) > (v_at, v_tabla, v_llave)
       ORDER BY e.actualizado_at, e.tabla, e.llave
       LIMIT LEAST(p_batch, p_max_rows - v_read)
    )
    SELECT count(*)::int,
           count(*) FILTER (WHERE btrim(COALESCE(p.llave, '')) = '')::int,
           COALESCE(jsonb_agg(jsonb_build_object(
               'table', e.tabla, 'key', e.llave, 'version', e.version_sae::text,
               'data', e.datos, 'deleted', e.eliminado_at IS NOT NULL)
             ORDER BY p.actualizado_at, p.tabla, p.llave)
             FILTER (WHERE btrim(COALESCE(p.llave, '')) <> ''), '[]'::jsonb),
           (array_agg(jsonb_build_object('at', p.actualizado_at, 'tabla', p.tabla, 'llave', p.llave)
             ORDER BY p.actualizado_at DESC, p.tabla DESC, p.llave DESC))[1]
      INTO v_rows, v_blank, v_batch, v_last
      FROM page p
      JOIN public.sae_espejo e ON e.tabla = p.tabla AND e.llave = p.llave;

    EXIT WHEN v_rows = 0;

    -- SAE keeps a few rows with a blank key: nothing can point at them, so
    -- they are counted, not landed.
    IF jsonb_array_length(v_batch) > 0 THEN
      v_landed := v_landed + public.sae_inbound_apply(p_company_id, p_source_id, v_batch);
    END IF;

    v_read := v_read + v_rows;
    v_without_key := v_without_key + v_blank;
    v_cursor := v_last;
    v_at := (v_last->>'at')::timestamptz;
    v_tabla := v_last->>'tabla';
    v_llave := v_last->>'llave';
  END LOOP;

  UPDATE "saeSource"
     SET "copyCursor" = v_cursor, "updatedAt" = now()
   WHERE id = p_source_id AND "companyId" = p_company_id;

  RETURN jsonb_build_object(
    'read', v_read,
    'landed', v_landed,
    'withoutKey', v_without_key,
    'more', v_read >= p_max_rows,
    'cursor', v_cursor,
    'copyLastChange', (SELECT max(actualizado_at) FROM public.sae_espejo),
    'copyLastArrival', (SELECT max(recibido_at) FROM public.sae_sync_lotes)
  );
END;
$$;
