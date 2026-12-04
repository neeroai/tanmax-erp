\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';

DO $proof$
DECLARE
  company_id text; customer_id text; type_id text; group_id text; crew_id text;
  visit_id text; request_id text; reservation_id text; resource_id text; n integer;
BEGIN
  INSERT INTO company (name, "baseCurrencyCode", timezone)
    VALUES ('Capacity lifecycle', 'USD', 'UTC') RETURNING id INTO company_id;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('LIFE-' || id(), 'Customer', company_id, 'system') RETURNING id INTO customer_id;
  INSERT INTO "serviceVisitType" (name, kind, "companyId", "createdBy")
    VALUES ('Service', 'Service', company_id, 'system') RETURNING id INTO type_id;
  INSERT INTO "group" (name, "companyId") VALUES ('Crew', company_id) RETURNING id INTO group_id;
  INSERT INTO crew (name, "groupId", "companyId", "createdBy")
    VALUES ('Crew', group_id, company_id, 'system') RETURNING id INTO crew_id;

  -- The restore path owns this flag and later validates the imported data.
  PERFORM set_config('app.backup_load', 'on', true);
  EXECUTE 'SET LOCAL ROLE service_role';
  INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
    VALUES (company_id, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', 'system');
  INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
    VALUES (type_id, customer_id, '2027-01-04', 'Morning', crew_id, company_id, 'system') RETURNING id INTO visit_id;
  INSERT INTO "serviceVisitRequest" ("companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description, status,
    "resultVisitId", "idempotencyKey", "requestPayload", "createdBy")
    VALUES (company_id, customer_id, type_id, 'customer', 'customer', 'test-requester', 'Service', 'converted',
      visit_id, 'lifecycle-key', '{}'::jsonb, 'system') RETURNING id INTO request_id;
  INSERT INTO "serviceVisitLegacyRequest" ("companyId", "requestId", "externalRequestId", "createdBy")
    VALUES (company_id, request_id, gen_random_uuid(), 'system');
  INSERT INTO "serviceVisitReservation" ("companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
    VALUES (company_id, visit_id, 'legacy-citas', gen_random_uuid(), 'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', 'system') RETURNING id INTO reservation_id;
  INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "crewId", "verifiedAt", "createdBy")
    VALUES (company_id, gen_random_uuid(), 'crew', crew_id, now(), 'system') RETURNING id INTO resource_id;
  INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
    VALUES (company_id, reservation_id, resource_id, '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'system');
  PERFORM set_config('app.backup_load', 'off', true);
  PERFORM service_visit_assert_company_capacity(company_id);
  DELETE FROM company WHERE id = company_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN RAISE EXCEPTION 'service role did not delete the synthetic company'; END IF;
  EXECUTE 'RESET ROLE';
END
$proof$;
ROLLBACK;
