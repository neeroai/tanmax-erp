-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Carbon's restore/import supplies the original states, pieces and events.
-- When replica mode is unavailable, these normal-write triggers must not
-- reject closed records or create a second history during that load.
DROP TRIGGER IF EXISTS "serviceVisit_guard" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_guard"
  BEFORE INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW
  WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_guard();

DROP TRIGGER IF EXISTS "serviceVisit_log" ON "serviceVisit";
CREATE TRIGGER "serviceVisit_log"
  AFTER INSERT OR UPDATE ON "serviceVisit"
  FOR EACH ROW
  WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_log();

DROP TRIGGER IF EXISTS "serviceVisitPiece_guard" ON "serviceVisitPiece";
CREATE TRIGGER "serviceVisitPiece_guard"
  BEFORE INSERT OR UPDATE OR DELETE ON "serviceVisitPiece"
  FOR EACH ROW
  WHEN (current_setting('app.backup_load', true) IS DISTINCT FROM 'on')
  EXECUTE FUNCTION service_visit_piece_guard();
