// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const firstWriter of ["address", "visit"] as const) {
  databaseTest(`location snapshot serializes with address edits when ${firstWriter} writes first`, async () => {
    const f = await alwaysPostFixture();
    const first = await connectLocalTestDatabase();
    const second = await connectLocalTestDatabase();
    const address = `${f.prefix}-address`;
    const site = `${f.prefix}-site`;
    const type = `${f.prefix}-type`;
    const visit = `${f.prefix}-visit`;
    let ready!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    let holder: Promise<void> | undefined;
    let writer: Promise<unknown> | undefined;
    let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO address (id,"companyId","addressLine1") VALUES (${address},${f.companyId},'Old')`.execute(trx);
        await sql`INSERT INTO "customerLocation" (id,"companyId","customerId","addressId",name)
          VALUES (${site},${f.companyId},${f.customerId},${address},'Site')`.execute(trx);
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy")
          VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      });
      const writeAddress = (db: typeof first) => sql`UPDATE address SET "addressLine1"='New' WHERE id=${address}`.execute(db);
      const writeVisit = (db: typeof first) => sql`INSERT INTO "serviceVisit"
        (id,"visitTypeId","customerId","customerLocationId","visitDate",slot,"companyId","createdBy")
        VALUES (${visit},${type},${f.customerId},${site},'2027-01-04','Morning',${f.companyId},${USER})`.execute(db);
      const firstPid = await backendPid(first);
      const secondPid = await backendPid(second);
      holder = first.transaction().execute(async (trx) => {
        if (firstWriter === "address") await writeAddress(trx);
        else await writeVisit(trx);
        ready();
        await released;
      });
      void holder.catch(() => undefined);
      await Promise.race([held, holder]);
      writer = firstWriter === "address" ? writeVisit(second) : writeAddress(second);
      void writer.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, firstPid, secondPid, () => settled);
      expect(settled).toBe(false);
      release();
      await holder;
      await writer;
      const result = await sql<{ address: string }>`SELECT "locationSnapshot"->>'addressLine1' AS address
        FROM "serviceVisit" WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(f.db);
      expect(result.rows[0].address).toBe(firstWriter === "address" ? "New" : "Old");
    } finally {
      release();
      await holder?.catch(() => undefined);
      await writer?.catch(() => undefined);
      await first.destroy();
      await second.destroy();
      await f.cleanup();
    }
  });
}
