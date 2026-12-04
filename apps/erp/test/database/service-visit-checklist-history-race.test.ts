// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { Pool } from "pg";
import { expect } from "vitest";
import { deleteDatasetVisitHistory } from "../../../../packages/database/src/datasets/visit-history-wipe";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest("concurrent checklist marks record a single ordered history", async () => {
  const f = await alwaysPostFixture();
  const first = await connectLocalTestDatabase();
  const second = await connectLocalTestDatabase();
  const visit = `${f.prefix}-checklist-visit`;
  const type = `${f.prefix}-checklist-type`;
  let ready!: () => void;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { ready = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  let holder: Promise<void> | undefined;
  let writer: Promise<unknown> | undefined;
  let settled = false;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy","completionPolicy")
        VALUES (${type},'Service','Service',${f.companyId},${USER},'{"checklist":["A","B"],"before":0,"after":0,"general":0}')`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
        VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status='In Progress',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
    });
    const firstPid = await backendPid(first);
    const secondPid = await backendPid(second);
    holder = first.transaction().execute(async (trx) => {
      await sql`SELECT service_visit_mark_checklist(${f.companyId},${visit},0,true,${USER})`.execute(trx);
      ready();
      await released;
    });
    void holder.catch(() => undefined);
    await Promise.race([held, holder]);
    writer = sql`SELECT service_visit_mark_checklist(${f.companyId},${visit},1,true,${USER})`.execute(second);
    void writer.then(() => { settled = true; }, () => { settled = true; });
    await waitUntilBlocked(f.db, firstPid, secondPid, () => settled);
    expect(settled).toBe(false);
    release();
    await holder;
    await writer;
    const history = await sql<{ sequence: number; position: number; previousValue: boolean | null; newValue: boolean; createdBy: string }>`
      SELECT sequence,position,"previousValue","newValue","createdBy" FROM "serviceVisitChecklistEvent"
      WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${visit} ORDER BY sequence`.execute(f.db);
    expect(history.rows).toEqual([
      { sequence: 1, position: 0, previousValue: null, newValue: true, createdBy: USER },
      { sequence: 2, position: 1, previousValue: null, newValue: true, createdBy: USER }
    ]);
  } finally {
    release();
    await holder?.catch(() => undefined);
    await writer?.catch(() => undefined);
    await first.destroy();
    await second.destroy();
    await f.cleanup();
  }
});

databaseTest("controlled checklist cleanup is scoped and rolls back", async () => {
  const a = await alwaysPostFixture();
  const b = await alwaysPostFixture();
  const pool = new Pool({ connectionString: process.env.SUPABASE_DB_URL });
  const client = await pool.connect();
  try {
    for (const f of [a, b]) {
      await seed(f, async (trx) => {
        const type = `${f.prefix}-wipe-type`;
        const visit = `${f.prefix}-wipe-visit`;
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy","completionPolicy")
          VALUES (${type},'Service','Service',${f.companyId},${USER},'{"checklist":["A"],"before":0,"after":0,"general":0}')`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
          VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status='In Progress',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
        await sql`SELECT service_visit_mark_checklist(${f.companyId},${visit},0,true,${USER})`.execute(trx);
      });
    }
    await client.query("BEGIN");
    await deleteDatasetVisitHistory(client, a.companyId, "serviceVisitChecklistEvent");
    await deleteDatasetVisitHistory(client, a.companyId, "serviceVisitChecklistMark");
    const counts = await client.query<{ companyId: string; count: string }>(
      `SELECT "companyId", count(*)::text FROM "serviceVisitChecklistEvent" WHERE "companyId"=ANY($1::text[]) GROUP BY "companyId"`,
      [[a.companyId, b.companyId]]
    );
    expect(counts.rows).toEqual([{ companyId: b.companyId, count: "1" }]);
    const marker = await client.query<{ value: string }>("SELECT current_setting('app.backup_load',true) AS value");
    expect(marker.rows[0]?.value).not.toBe("on");
    await client.query("ROLLBACK");
    const restored = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitChecklistEvent" WHERE "companyId"=${a.companyId}`.execute(a.db);
    expect(restored.rows[0]?.count).toBe("1");
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
    await a.cleanup();
    await b.cleanup();
  }
});
