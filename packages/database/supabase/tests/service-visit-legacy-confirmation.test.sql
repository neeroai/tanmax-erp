\set ON_ERROR_STOP on
BEGIN;
SET LOCAL "app.sync_in_progress" = 'true';
SET LOCAL "app.backup_load" = 'on';

DO $proof$
DECLARE
  company_a text; company_b text; customer_a text; customer_b text;
  type_a text; type_b text; visit_a text; visit_b text; booking_a text; booking_b text;
  source_id uuid := gen_random_uuid(); actor_ref text := gen_random_uuid()::text;
  n integer;
BEGIN
  INSERT INTO company (name, "baseCurrencyCode", timezone)
    VALUES ('Confirmation A', 'USD', 'UTC') RETURNING id INTO company_a;
  INSERT INTO company (name, "baseCurrencyCode", timezone)
    VALUES ('Confirmation B', 'USD', 'UTC') RETURNING id INTO company_b;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CONF-' || id(), 'Customer A', company_a, 'system') RETURNING id INTO customer_a;
  INSERT INTO customer ("readableId", name, "companyId", "createdBy")
    VALUES ('CONF-' || id(), 'Customer B', company_b, 'system') RETURNING id INTO customer_b;
  INSERT INTO "serviceVisitType" (name, kind, "companyId", "createdBy")
    VALUES ('Service', 'Service', company_a, 'system') RETURNING id INTO type_a;
  INSERT INTO "serviceVisitType" (name, kind, "companyId", "createdBy")
    VALUES ('Service', 'Service', company_b, 'system') RETURNING id INTO type_b;
  INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
    VALUES (type_a, customer_a, '2027-01-04', 'Morning', company_a, 'system') RETURNING id INTO visit_a;
  INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
    VALUES (type_b, customer_b, '2027-01-04', 'Morning', company_b, 'system') RETURNING id INTO visit_b;
  INSERT INTO "serviceVisitReservation" ("companyId", "serviceVisitId", integration, "externalId", "createdBy")
    VALUES (company_a, visit_a, 'legacy-citas', gen_random_uuid(), 'system') RETURNING id INTO booking_a;
  INSERT INTO "serviceVisitReservation" ("companyId", "serviceVisitId", integration, "externalId", "createdBy")
    VALUES (company_b, visit_b, 'legacy-citas', gen_random_uuid(), 'system') RETURNING id INTO booking_b;

  INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, reason, version, "respondedAt", "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
    VALUES (company_a, booking_a, source_id, 'customer', actor_ref, 'declined', 'Different time', 3, '2026-11-01T12:00:00Z', '2026-10-01T12:00:00Z', '2026-11-01T12:00:00Z', 'system');
  SELECT count(*) INTO n FROM "serviceVisitLegacyConfirmation" WHERE "companyId" = company_a
    AND "reservationId" = booking_a AND "externalId" = source_id AND "partyRef" = actor_ref
    AND status = 'declined' AND reason = 'Different time' AND version = 3
    AND "sourceCreatedAt" = '2026-10-01T12:00:00Z'::timestamptz;
  IF n <> 1 THEN RAISE EXCEPTION 'source values not preserved'; END IF;
  BEGIN
    INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
      VALUES (company_a, booking_b, gen_random_uuid(), 'customer', actor_ref, 'pending', 0, now(), now(), 'system');
    RAISE EXCEPTION 'cross-company reservation accepted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
      VALUES (company_a, booking_a, gen_random_uuid(), 'customer', actor_ref, 'pending', 0, now(), now(), 'system');
    RAISE EXCEPTION 'duplicate actor accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
      VALUES (company_a, booking_a, source_id, 'customer', 'another', 'pending', 0, now(), now(), 'system');
    RAISE EXCEPTION 'duplicate source id accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
      VALUES (company_a, booking_a, gen_random_uuid(), 'customer', 'another', 'other', 0, now(), now(), 'system');
    RAISE EXCEPTION 'invalid source status accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    DELETE FROM "serviceVisitReservation" WHERE id = booking_a AND "companyId" = company_a;
    RAISE EXCEPTION 'reservation with confirmation deleted';
  EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END
$proof$;
ROLLBACK;
