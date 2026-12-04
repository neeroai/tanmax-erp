// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("native visits, people and membership changes share capacity", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const typeId = `${f.prefix}-type`;
  const groups = [0, 1, 2].map((n) => `${f.prefix}-group-${n}`);
  const crews = [0, 1, 2].map((n) => `${f.prefix}-crew-${n}`);
  const visits = [0, 1, 2].map((n) => `${f.prefix}-visit-${n}`);
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-employee-type`}, 'Type', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES (${USER}, ${f.companyId}, ${`${f.prefix}-employee-type`}, true)`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "group" (id, name, "companyId") VALUES
        (${groups[0]}, 'A', ${f.companyId}), (${groups[1]}, 'B', ${f.companyId}), (${groups[2]}, 'C', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO membership ("groupId", "memberUserId") VALUES (${groups[0]}, ${USER}), (${groups[1]}, ${USER})`.execute(trx);
      await sql`INSERT INTO crew (id, name, "groupId", "companyId", "createdBy") VALUES
        (${crews[0]}, 'A', ${groups[0]}, ${f.companyId}, ${USER}), (${crews[1]}, 'B', ${groups[1]}, ${f.companyId}, ${USER}),
        (${crews[2]}, 'C', ${groups[2]}, ${f.companyId}, ${USER})`.execute(trx);
    });
    const schedule = (id: string, crewId: string) => sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "crewId", "companyId", "createdBy")
      VALUES (${id}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${crewId}, ${f.companyId}, ${USER})`.execute(db);
    const results = await Promise.allSettled([schedule(visits[0], crews[0]), schedule(visits[1], crews[1])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const refusal = results.find((r) => r.status === "rejected");
    expect(refusal?.status === "rejected" && refusal.reason).toMatchObject({ code: "23P01" });
    await schedule(visits[2], crews[2]);
    await expect(sql`INSERT INTO membership ("groupId", "memberUserId") VALUES (${groups[2]}, ${USER})`.execute(db))
      .rejects.toMatchObject({ code: "23P01" });
    const membership = await sql<{ n: string }>`SELECT count(*) AS n FROM membership
      WHERE "groupId" = ${groups[2]} AND "memberUserId" = ${USER}`.execute(f.db);
    expect(membership.rows[0].n).toBe("0");
    const externalVisit = `${f.prefix}-external`;
    const reservation = `${f.prefix}-external-reservation`;
    const person = `${f.prefix}-person`;
    await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${externalVisit}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
      VALUES (${reservation}, ${f.companyId}, ${externalVisit}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", "employeeId", "verifiedAt", "createdBy")
      VALUES (${person}, ${f.companyId}, ${crypto.randomUUID()}::uuid, 'person', ${USER}, now(), ${USER})`.execute(db);
    await expect(sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
      VALUES (${f.companyId}, ${reservation}, ${person}, '2027-01-04T08:30:00Z', '2027-01-04T09:30:00Z', ${USER})`.execute(db))
      .rejects.toMatchObject({ code: "23P01" });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
