// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("each review keeps its own comment and optional rating", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-review-type`;
  const visitId = `${f.prefix}-review-visit`;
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
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
    });
    await sql`UPDATE "serviceVisit" SET status = 'Scheduled', "updatedBy" = ${USER}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET status = 'In Progress', "updatedBy" = ${USER}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET "arrivedAt" = now(), "updatedBy" = ${USER}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET status = 'To Validate', "updatedBy" = ${USER}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET status = 'In Progress', comment = 'Needs work', rating = 2, "updatedBy" = ${reviewerId}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET status = 'To Validate', "updatedBy" = ${USER}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`UPDATE "serviceVisit" SET status = 'Completed', comment = 'Done', rating = 5,
      "validatedBy" = ${reviewerId}, "validatedAt" = now(), "updatedBy" = ${reviewerId}
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);

    const events = await sql<{ status: string; reason: string; reviewRating: number; createdBy: string }>`
      SELECT status, reason, "reviewRating", "createdBy" FROM "serviceVisitEvent"
      WHERE "companyId" = ${f.companyId} AND "serviceVisitId" = ${visitId}
        AND "fromStatus" = 'To Validate'`.execute(f.db);
    expect(events.rows).toEqual(expect.arrayContaining([
      { status: "In Progress", reason: "Needs work", reviewRating: 2, createdBy: reviewerId },
      { status: "Completed", reason: "Done", reviewRating: 5, createdBy: reviewerId }
    ]));
    expect(events.rows).toHaveLength(2);
    await expect(sql`UPDATE "serviceVisitEvent" SET "reviewRating" = 1
      WHERE "companyId" = ${f.companyId} AND "serviceVisitId" = ${visitId} AND "fromStatus" = 'To Validate'`.execute(f.db)).rejects.toThrow(/VISIT_LOG_IMMUTABLE/);
  } finally {
    await f.cleanup();
  }
});
