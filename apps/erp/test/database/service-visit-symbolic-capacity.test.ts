// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("unconfigured slots allow separate halves and reject a full-day overlap", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase();
  const type = `${f.prefix}-symbolic-type`;
  const groups = [0, 1, 2].map((n) => `${f.prefix}-symbolic-group-${n}`);
  const crews = [0, 1, 2].map((n) => `${f.prefix}-symbolic-crew-${n}`);
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      for (const [index, group] of groups.entries()) {
        await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${group},${`Group ${index}`},${f.companyId})`.execute(trx);
        await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${group},${USER})`.execute(trx);
        await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crews[index]},${`Crew ${index}`},${group},${f.companyId},${USER})`.execute(trx);
      }
    });
    const add = (index: number, slot: "Morning" | "Afternoon" | "Day") => sql`INSERT INTO "serviceVisit"
      (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
      VALUES (${`${f.prefix}-symbolic-visit-${index}`},${type},${f.customerId},'2099-01-05',${slot},${crews[index]},${f.companyId},${USER})`.execute(db);
    await add(0,"Morning");
    await add(1,"Afternoon");
    await expect(add(2,"Day")).rejects.toMatchObject({ code: "23P01" });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
