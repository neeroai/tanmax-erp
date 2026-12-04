-- SPDX-License-Identifier: AGPL-3.0-only
-- Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
-- including ports, remain AGPLv3; serving them over a network requires releasing their source.

-- Forked from 20261202150130_service-visits.sql. Serialize a piece change
-- with validation so a closed measurement cannot lose its last piece.
CREATE OR REPLACE FUNCTION service_visit_piece_guard()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_from "serviceVisitPiece"%ROWTYPE;
  v_to "serviceVisitPiece"%ROWTYPE;
  v_status "serviceVisitStatus";
BEGIN
  v_from := CASE WHEN TG_OP = 'INSERT' THEN NEW ELSE OLD END;
  v_to := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- Lock both parents in the same order when a piece moves. The visit is
  -- absent while its own delete cascades here.
  FOR v_status IN
    SELECT s."status" FROM "serviceVisit" s
     WHERE (s."id" = v_from."serviceVisitId" AND s."companyId" = v_from."companyId")
        OR (s."id" = v_to."serviceVisitId" AND s."companyId" = v_to."companyId")
     ORDER BY s."companyId", s."id" FOR UPDATE
  LOOP
    IF v_status IN ('Completed', 'Cancelled', 'Not Done') THEN
      RAISE EXCEPTION 'VISIT_CLOSED: a closed visit does not change' USING ERRCODE = '23514';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;
