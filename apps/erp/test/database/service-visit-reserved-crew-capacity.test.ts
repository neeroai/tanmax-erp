// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

for (const first of ["crew", "person"] as const) databaseTest(`a reserved crew occupies its people when ${first} is assigned first`, async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase();
  const type = `${f.prefix}-reserved-type`, group = `${f.prefix}-reserved-group`;
  const crew = `${f.prefix}-reserved-crew`, crewResource = `${f.prefix}-crew-resource`;
  const person = `${f.prefix}-person-resource`;
  const visits = ["crew", "person"].map((name) => `${f.prefix}-visit-${name}`);
  const bookings = ["crew", "person"].map((name) => `${f.prefix}-booking-${name}`);
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-employee-type`},'Type',${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${USER},${f.companyId},${`${f.prefix}-employee-type`},true)`.execute(trx);
      await sql`SET LOCAL session_replication_role=origin`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId",timezone,"morningStart","morningEnd","afternoonStart","afternoonEnd","dayStart","dayEnd","createdBy")
        VALUES (${f.companyId},'UTC','09:00','10:00','10:00','11:00','09:00','11:00',${USER})`.execute(trx);
      await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${group},'Crew',${f.companyId})`.execute(trx);
      await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${group},${USER})`.execute(trx);
      await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew},'Crew',${group},${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id,"companyId","externalId","resourceType","crewId","verifiedAt","createdBy")
        VALUES (${crewResource},${f.companyId},${crypto.randomUUID()}::uuid,'crew',${crew},now(),${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id,"companyId","externalId","resourceType","employeeId","verifiedAt","createdBy")
        VALUES (${person},${f.companyId},${crypto.randomUUID()}::uuid,'person',${USER},now(),${USER})`.execute(trx);
      for (const [index, visit] of visits.entries()) {
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
          VALUES (${visit},${type},${f.customerId},'2099-01-05','Morning',${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisitReservation" (id,"companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"createdBy")
          VALUES (${bookings[index]},${f.companyId},${visit},'legacy-citas',${crypto.randomUUID()}::uuid,'scheduled',
            '2099-01-05T09:00:00Z','2099-01-05T10:00:00Z','UTC',${USER})`.execute(trx);
      }
    });
    const assign = (booking: string, resource: string) => sql`INSERT INTO "serviceVisitReservationResource"
      ("companyId","reservationId","resourceId","startsAt","endsAt","createdBy")
      VALUES (${f.companyId},${booking},${resource},'2099-01-05T09:00:00Z','2099-01-05T10:00:00Z',${USER})`.execute(db);
    if (first === "crew") {
      await assign(bookings[0], crewResource);
      await expect(assign(bookings[1], person)).rejects.toMatchObject({ code: "23P01" });
    } else {
      await assign(bookings[1], person);
      await expect(assign(bookings[0], crewResource)).rejects.toMatchObject({ code: "23P01" });
    }
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
