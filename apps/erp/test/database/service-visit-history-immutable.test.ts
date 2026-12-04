// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("closed visits and their history cannot be deleted directly", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-visit-type`;
  const reviewerId = `${f.prefix}-reviewer`;
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "user" (id,email) VALUES (${reviewerId},${`${reviewerId}@synthetic.invalid`})`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (${`${f.prefix}-admin-type`},'Admin',${f.companyId},'Admin')`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${reviewerId},${f.companyId},${`${f.prefix}-admin-type`},true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${reviewerId},${f.companyId},'employee')`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      for (const status of ["Cancelled", "Not Done", "Completed"] as const) {
        const id = `${f.prefix}-${status}`;
        await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${id}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
        if (status === "Completed") {
          await sql`UPDATE "serviceVisit" SET status = 'In Progress' WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET "arrivedAt" = NOW() WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status = 'To Validate' WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status = 'Completed', "validatedBy" = ${reviewerId}, "validatedAt" = NOW(), "updatedBy" = ${reviewerId}
            WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
        } else {
          await sql`UPDATE "serviceVisit" SET status = ${status}::"serviceVisitStatus", reason = 'Customer request'
            WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(trx);
        }
      }
    });
    for (const status of ["Cancelled", "Not Done", "Completed"] as const) {
      const id = `${f.prefix}-${status}`;
      await expect(sql`DELETE FROM "serviceVisit" WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_CLOSED/);
      await expect(sql`DELETE FROM "serviceVisitEvent" WHERE "serviceVisitId" = ${id} AND "companyId" = ${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_LOG_IMMUTABLE/);
    }
  } finally {
    await f.cleanup();
  }
});

databaseTest("a company restore can wipe visit history without replica mode", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy") VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Customer request' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });
    await f.db.transaction().execute(async (trx) => {
      await sql`SET LOCAL app.backup_load = 'on'`.execute(trx);
      await sql`DELETE FROM "serviceVisitEvent" WHERE "serviceVisitId" = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`DELETE FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });
    const result = await sql<{ count: number }>`SELECT count(*)::int AS count FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(result.rows).toEqual([{ count: 0 }]);
  } finally {
    await f.cleanup();
  }
});
