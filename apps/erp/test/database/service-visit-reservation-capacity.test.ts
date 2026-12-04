// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("overlapping resource reservations serialize and adjacent ones fit", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const typeId = `${f.prefix}-type`;
  const resourceId = `${f.prefix}-resource`;
  const reservations = [0, 1, 2].map((n) => `${f.prefix}-reservation-${n}`);
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration"
        ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${`${f.prefix}-visit-0`}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER}),
          (${`${f.prefix}-visit-1`}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER}),
          (${`${f.prefix}-visit-2`}, ${typeId}, ${f.customerId}, '2027-01-04', 'Afternoon', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
        VALUES (${reservations[0]}, ${f.companyId}, ${`${f.prefix}-visit-0`}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER}),
          (${reservations[1]}, ${f.companyId}, ${`${f.prefix}-visit-1`}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER}),
          (${reservations[2]}, ${f.companyId}, ${`${f.prefix}-visit-2`}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'scheduled', '2027-01-04T10:00:00Z', '2027-01-04T11:00:00Z', 'UTC', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${resourceId}, ${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
    });
    const reserve = (reservationId: string, start: string, end: string) =>
      sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
        VALUES (${f.companyId}, ${reservationId}, ${resourceId}, ${start}::timestamptz, ${end}::timestamptz, ${USER})`.execute(db);
    const concurrent = await Promise.allSettled([
      reserve(reservations[0], "2027-01-04T09:00:00Z", "2027-01-04T10:00:00Z"),
      reserve(reservations[1], "2027-01-04T09:00:00Z", "2027-01-04T10:00:00Z")
    ]);
    expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const refusal = concurrent.find((result) => result.status === "rejected");
    expect(refusal?.status === "rejected" && refusal.reason).toMatchObject({ code: "23P01" });
    const winner = concurrent[0].status === "fulfilled" ? reservations[0] : reservations[1];
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "assignmentRole", "startsAt", "endsAt", "blocksCapacity", "createdBy")
      VALUES (${f.companyId}, ${winner}, ${resourceId}, 'observer', '2027-01-04T09:15:00Z', '2027-01-04T09:45:00Z', false, ${USER})`.execute(db);
    await expect(sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "assignmentRole", "startsAt", "endsAt", "createdBy")
      VALUES (${f.companyId}, ${winner}, ${resourceId}, 'secondary', '2027-01-04T09:15:00Z', '2027-01-04T09:45:00Z', ${USER})`.execute(db))
      .rejects.toMatchObject({ code: "23P01" });
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "assignmentRole", "startsAt", "endsAt", "createdBy")
      VALUES (${f.companyId}, ${winner}, ${resourceId}, 'secondary', '2027-01-04T08:00:00Z', '2027-01-04T09:00:00Z', ${USER})`.execute(db);
    await reserve(reservations[2], "2027-01-04T10:00:00Z", "2027-01-04T11:00:00Z");
    const rows = await sql<{ n: string }>`SELECT count(*) AS n FROM "serviceVisitReservationResource"
      WHERE "companyId" = ${f.companyId} AND "resourceId" = ${resourceId}`.execute(f.db);
    expect(rows.rows[0].n).toBe("4");
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
