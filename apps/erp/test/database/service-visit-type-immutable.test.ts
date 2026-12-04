// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

for (const writerType of ["visit", "request"] as const) {
for (const first of ["use", "type"] as const) {
  databaseTest(`type family and first ${writerType} serialize when ${first} writes first`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const held = signal();
    const release = signal();
    const typeId = `${f.prefix}-type`;
    let holding: Promise<void> | undefined;
    let running: Promise<unknown> | undefined;
    let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      });
      const insert = (db: typeof holder) => writerType === "visit"
        ? sql`INSERT INTO "serviceVisit"
          ("visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(db)
        : sql`INSERT INTO "serviceVisitRequest" ("companyId", "customerId", "visitTypeId", source,
          "requesterType", "requesterId", description, "idempotencyKey", "requestPayload", "createdBy")
          VALUES (${f.companyId}, ${f.customerId}, ${typeId}, 'customer', 'customer', ${USER},
            'Request', 'one', '{}'::jsonb, ${USER})`.execute(db);
      const reclassify = (db: typeof holder) => sql`UPDATE "serviceVisitType" SET kind = 'Delivery'
        WHERE id = ${typeId} AND "companyId" = ${f.companyId}`.execute(db);
      const holderPid = await backendPid(holder);
      const writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        if (first === "use") await insert(trx); else await reclassify(trx);
        held.resolve();
        await release.promise;
      });
      void holding.catch(() => undefined);
      await Promise.race([held.promise, holding]);
      running = first === "use" ? reclassify(writer) : insert(writer);
      void running.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release.resolve();
      await holding;
      if (first === "use") await expect(running).rejects.toThrow(/VISIT_TYPE_IN_USE/);
      else await expect(running).resolves.toBeDefined();
      const result = await sql<{ kind: string; uses: number }>`SELECT t.kind::text AS kind,
        ((SELECT count(*)::int FROM "serviceVisit" v WHERE v."visitTypeId" = t.id AND v."companyId" = t."companyId") +
         (SELECT count(*)::int FROM "serviceVisitRequest" r WHERE r."visitTypeId" = t.id AND r."companyId" = t."companyId")) AS uses
        FROM "serviceVisitType" t WHERE t.id = ${typeId} AND t."companyId" = ${f.companyId}`.execute(f.db);
      expect(result.rows).toEqual([{ kind: first === "use" ? "Service" : "Delivery", uses: 1 }]);
    } finally {
      release.resolve();
      await holding?.catch(() => undefined);
      await running?.catch(() => undefined);
      await holder.destroy();
      await writer.destroy();
      await f.cleanup();
    }
  });
}
}

databaseTest("a request also makes its type family immutable", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-type`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" ("companyId", "customerId", "visitTypeId", source,
        "requesterType", "requesterId", description, "idempotencyKey", "requestPayload", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${typeId}, 'customer', 'customer', ${USER},
          'Request', 'one', '{}'::jsonb, ${USER})`.execute(trx);
    });
    await expect(sql`UPDATE "serviceVisitType" SET kind = 'Delivery'
      WHERE id = ${typeId} AND "companyId" = ${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_TYPE_IN_USE/);
  } finally {
    await f.cleanup();
  }
});
