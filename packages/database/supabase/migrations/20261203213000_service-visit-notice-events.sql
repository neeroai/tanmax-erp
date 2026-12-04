-- SPDX-License-Identifier: AGPL-3.0-only
-- Freeze facts in the same transaction as a decision or visit status event.
-- Unknown fields remain null. Calendar identity/attachments are not certified
-- by this capture; no event besides submitted has a registered mail consumer.
CREATE OR REPLACE FUNCTION public.service_visit_capture_notice_event()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW."eventType" NOT IN ('converted', 'visit_scheduled', 'visit_cancelled', 'rejected', 'withdrawn') THEN
    RETURN NEW;
  END IF;
  INSERT INTO "serviceVisitRequestNoticeSnapshot" ("companyId", "requestId", "eventId", facts, "createdBy")
  SELECT NEW."companyId", NEW."requestId", NEW.id,
    jsonb_build_object(
      'eventType', NEW."eventType", 'eventVersion', NEW.version,
      'requestStatus', NEW."toStatus"::text, 'requestType', r."requestType",
      'recipientType', r."requesterType", 'recipientId', r."requesterId",
      'typeName', t.name, 'worksiteName', COALESCE(r."locationDraft"->>'name', l.name),
      'reason', CASE WHEN NEW."eventType" = 'visit_cancelled' THEN v.reason ELSE r.reason END,
      'visitId', v.id, 'visitStatus', v.status::text,
      'reservationId', b.id, 'reservationStatus', b.status::text, 'reservationVersion', b.version,
      'startsAt', to_char(b."startsAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'endsAt', to_char(b."endsAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'timezone', b.timezone, 'calendarIdentityCertified', false, 'attachmentsCertified', false
    ), NEW."createdBy"
  FROM "serviceVisitRequest" r
  LEFT JOIN "serviceVisitType" t ON t.id=r."visitTypeId" AND t."companyId"=r."companyId"
  LEFT JOIN "customerLocation" l ON l.id=r."customerLocationId" AND l."companyId"=r."companyId" AND l."customerId"=r."customerId"
  LEFT JOIN "serviceVisit" v ON v.id=r."resultVisitId" AND v."companyId"=r."companyId"
  LEFT JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId" AND b."serviceVisitId"=v.id
  WHERE r.id=NEW."requestId" AND r."companyId"=NEW."companyId";
  IF NOT FOUND THEN RAISE EXCEPTION 'VISIT_NOTICE_REQUEST_NOT_FOUND' USING ERRCODE = '23503'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS service_visit_notice_event_capture ON "serviceVisitRequestEvent";
CREATE TRIGGER service_visit_notice_event_capture AFTER INSERT ON "serviceVisitRequestEvent"
  FOR EACH ROW EXECUTE FUNCTION public.service_visit_capture_notice_event();
