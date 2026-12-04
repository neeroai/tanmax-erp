// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("an active crew cannot silently traverse a foreign company's group", async () => {
  const a = await alwaysPostFixture();
  const b = await alwaysPostFixture();
  const db = await connectLocalTestDatabase();
  const root = `${a.prefix}-root`, foreign = `${b.prefix}-foreign`, crew = `${a.prefix}-crew`, type = `${a.prefix}-type`;
  try {
    await seed(b, async (trx) => {
      await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${foreign},'Foreign',${b.companyId})`.execute(trx);
    });
    await seed(a, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${a.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId",timezone,"morningStart","morningEnd","afternoonStart","afternoonEnd","dayStart","dayEnd","createdBy")
        VALUES (${a.companyId},'UTC','09:00','10:00','10:00','11:00','09:00','11:00',${USER})`.execute(trx);
      await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${root},'Root',${a.companyId})`.execute(trx);
      await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew},'Crew',${root},${a.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
        VALUES (${`${a.prefix}-visit`},${type},${a.customerId},'2099-01-05','Morning',${crew},${a.companyId},${USER})`.execute(trx);
    });
    await expect(sql`INSERT INTO membership ("groupId","memberGroupId") VALUES (${root},${foreign})`.execute(db))
      .rejects.toMatchObject({ code: "23514" });
    const retained = await sql<{ count: string }>`SELECT count(*)::text AS count FROM membership WHERE "groupId"=${root} AND "memberGroupId"=${foreign}`.execute(db);
    expect(retained.rows[0].count).toBe("0");
  } finally {
    await db.destroy();
    await a.cleanup();
    await b.cleanup();
  }
});
