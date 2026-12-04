-- Legacy assigns a role and its own interval to every resource. Different
-- nonblocking roles for one resource are distinct; the GiST exclusion still
-- rejects overlapping blocking assignments, including within one reservation.
ALTER TABLE "serviceVisitReservationResource" ADD COLUMN IF NOT EXISTS "externalAssignmentId" UUID;
DROP INDEX IF EXISTS "serviceVisitReservationResource_primary_key";
DO $$ DECLARE old_name text; BEGIN
  SELECT c.conname INTO old_name FROM pg_constraint c WHERE c.conrelid = '"serviceVisitReservationResource"'::regclass
    AND c.contype = 'u' AND c.conkey = ARRAY[
      (SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'reservationId'),
      (SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'resourceId'),
      (SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'companyId')
    ]::smallint[];
  IF old_name IS NOT NULL THEN EXECUTE format('ALTER TABLE "serviceVisitReservationResource" DROP CONSTRAINT %I', old_name); END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = '"serviceVisitReservationResource"'::regclass
    AND conname = 'serviceVisitReservationResource_assignment_key') THEN
    ALTER TABLE "serviceVisitReservationResource" ADD CONSTRAINT "serviceVisitReservationResource_assignment_key"
      UNIQUE ("reservationId", "resourceId", "assignmentRole", "companyId");
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "serviceVisitReservationResource_externalAssignmentId_key"
  ON "serviceVisitReservationResource" ("companyId", "externalAssignmentId") WHERE "externalAssignmentId" IS NOT NULL;

-- Forked from 20261203062727_service-visit-capacity-authority.sql. The booking
-- must match its Carbon slot; each resource keeps and blocks its own interval.
CREATE OR REPLACE FUNCTION service_visit_assert_company_capacity(p_company_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_tz text;
BEGIN
  PERFORM assert_company_access(p_company_id);
  PERFORM pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || p_company_id, 0));
  SELECT timezone INTO v_tz FROM "serviceVisitSlotConfiguration" WHERE "companyId" = p_company_id;
  IF v_tz IS NULL THEN
    IF EXISTS (SELECT 1 FROM "serviceVisitReservationResource" x
      WHERE x."companyId" = p_company_id AND x."blocksCapacity" AND x."endsAt" > clock_timestamp()) THEN
      RAISE EXCEPTION 'VISIT_CAPACITY_CONFIG_REQUIRED: active resources need slot configuration' USING ERRCODE = '23514';
    END IF;
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = v_tz) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_TIMEZONE: invalid configured timezone' USING ERRCODE = '23514';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "serviceVisitReservationResource" x
    JOIN "serviceVisitReservation" b ON b.id = x."reservationId" AND b."companyId" = x."companyId"
    JOIN "serviceVisitResource" r ON r.id = x."resourceId" AND r."companyId" = x."companyId"
    JOIN "serviceVisit" v ON v.id = b."serviceVisitId" AND v."companyId" = b."companyId"
    JOIN "serviceVisitSlotConfiguration" sc ON sc."companyId" = x."companyId"
    WHERE x."companyId" = p_company_id AND x."blocksCapacity" AND x."endsAt" > clock_timestamp()
      AND (NOT r.active OR b.status NOT IN ('tentative', 'scheduled', 'dispatched', 'traveling', 'on_site')
        OR b.status IS NULL
        OR v.status IN ('Cancelled', 'Not Done') OR b.timezone IS DISTINCT FROM sc.timezone
        OR b."startsAt" IS DISTINCT FROM ((v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningStart" WHEN 'Afternoon' THEN sc."afternoonStart" ELSE sc."dayStart" END) AT TIME ZONE sc.timezone)
        OR b."endsAt" IS DISTINCT FROM ((v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningEnd" WHEN 'Afternoon' THEN sc."afternoonEnd" ELSE sc."dayEnd" END) AT TIME ZONE sc.timezone)
        OR (r."resourceType" = 'person' AND r."employeeId" IS NULL)
        OR (r."resourceType" IN ('crew', 'contractor') AND r."crewId" IS NULL))
  ) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_UNRECONCILED: resource or booking is not reconciled' USING ERRCODE = '23514';
  END IF;

  -- A wall-clock boundary in a DST gap cannot describe an actual slot.
  IF EXISTS (
    SELECT 1 FROM "serviceVisit" v JOIN "serviceVisitSlotConfiguration" sc ON sc."companyId" = v."companyId"
    CROSS JOIN LATERAL (SELECT
      v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningStart" WHEN 'Afternoon' THEN sc."afternoonStart" ELSE sc."dayStart" END AS begins,
      v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningEnd" WHEN 'Afternoon' THEN sc."afternoonEnd" ELSE sc."dayEnd" END AS ends) t
    WHERE v."companyId" = p_company_id AND v."crewId" IS NOT NULL
      AND v.status NOT IN ('Cancelled', 'Not Done') AND v."visitDate" >= (clock_timestamp() AT TIME ZONE v_tz)::date
      AND (((t.begins AT TIME ZONE sc.timezone) AT TIME ZONE sc.timezone) IS DISTINCT FROM t.begins
        OR ((t.ends AT TIME ZONE sc.timezone) AT TIME ZONE sc.timezone) IS DISTINCT FROM t.ends
        OR (t.begins AT TIME ZONE sc.timezone) >= (t.ends AT TIME ZONE sc.timezone))
  ) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_TIMEZONE: slot boundary does not exist' USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    WITH native AS (
      SELECT v.id AS visit_id, v."crewId" AS crew_id, c."groupId" AS group_id,
        tstzrange(
          (v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningStart" WHEN 'Afternoon' THEN sc."afternoonStart" ELSE sc."dayStart" END) AT TIME ZONE sc.timezone,
          (v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningEnd" WHEN 'Afternoon' THEN sc."afternoonEnd" ELSE sc."dayEnd" END) AT TIME ZONE sc.timezone, '[)') AS period
      FROM "serviceVisit" v JOIN "crew" c ON c.id = v."crewId" AND c."companyId" = v."companyId"
      JOIN "serviceVisitSlotConfiguration" sc ON sc."companyId" = v."companyId"
      WHERE v."companyId" = p_company_id AND v.status NOT IN ('Cancelled', 'Not Done')
        AND v."visitDate" >= (clock_timestamp() AT TIME ZONE v_tz)::date
    ), occupancy AS (
      SELECT visit_id, 'crew:' || crew_id AS resource_key, period FROM native WHERE upper(period) > clock_timestamp()
      UNION ALL
      SELECT n.visit_id, 'person:' || m."memberUserId", n.period FROM native n
      JOIN membership m ON m."groupId" = n.group_id AND m."memberUserId" IS NOT NULL
      WHERE upper(n.period) > clock_timestamp()
      UNION ALL
      SELECT b."serviceVisitId", CASE WHEN r."employeeId" IS NOT NULL THEN 'person:' || r."employeeId"
        WHEN r."crewId" IS NOT NULL THEN 'crew:' || r."crewId" ELSE 'resource:' || r.id END,
        tstzrange(x."startsAt", x."endsAt", '[)')
      FROM "serviceVisitReservationResource" x
      JOIN "serviceVisitReservation" b ON b.id = x."reservationId" AND b."companyId" = x."companyId"
      JOIN "serviceVisitResource" r ON r.id = x."resourceId" AND r."companyId" = x."companyId"
      WHERE x."companyId" = p_company_id AND x."blocksCapacity" AND x."endsAt" > clock_timestamp()
    )
    SELECT 1 FROM occupancy a JOIN occupancy b ON a.resource_key = b.resource_key
      AND a.visit_id < b.visit_id AND a.period && b.period LIMIT 1
  ) THEN
    RAISE EXCEPTION 'VISIT_CAPACITY_CONFLICT: a resource is already reserved' USING ERRCODE = '23P01';
  END IF;
END;
$$;
