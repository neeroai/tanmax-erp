-- SPDX-License-Identifier: AGPL-3.0-only
-- Every writer advances the same version, including foreign-key updates.
ALTER TABLE "serviceVisitPiece" ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 0
  CHECK (version >= 0);

CREATE OR REPLACE FUNCTION service_visit_piece_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.version := OLD.version + 1;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "serviceVisitPiece_version" ON "serviceVisitPiece";
CREATE TRIGGER "serviceVisitPiece_version" BEFORE UPDATE ON "serviceVisitPiece"
FOR EACH ROW WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
EXECUTE FUNCTION service_visit_piece_version();
