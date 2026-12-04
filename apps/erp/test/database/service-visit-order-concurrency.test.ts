// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// An orderless visit and a change of its type to Installation must not both
// commit, regardless of which transaction takes the type row first.
import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import {
  connectLocalTestDatabase,
  databaseTest
} from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

for (const first of ["visit", "type"] as const) {
  databaseTest(
    `an orderless visit and reclassification cannot both commit when ${first} writes first`,
    async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const held = signal();
      const release = signal();
      let holding: Promise<void> | undefined;
      let running: Promise<unknown> | undefined;
      let settled = false;
      const typeId = `${f.prefix}-visit-type`;
      const visitId = `${f.prefix}-visit`;

      try {
        await seed(f, async (trx) => {
          await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
            VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(
            trx
          );
        });
        const holderPid = await backendPid(holder);
        const writerPid = await backendPid(writer);
        const insert = (db: typeof holder) =>
          sql`
          INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})
        `.execute(db);
        const reclassify = (db: typeof holder) =>
          sql`
          UPDATE "serviceVisitType" SET kind = 'Installation'
          WHERE id = ${typeId} AND "companyId" = ${f.companyId}
        `.execute(db);

        holding = holder.transaction().execute(async (trx) => {
          if (first === "visit") await insert(trx);
          else await reclassify(trx);
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);

        running = first === "visit" ? reclassify(writer) : insert(writer);
        void running.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          }
        );
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        expect(settled).toBe(false);

        release.resolve();
        await holding;
        await expect(running).rejects.toThrow(/VISIT_ORDER_REQUIRED/);

        const { rows } = await sql<{ kind: string; visits: number }>`
          SELECT t.kind::text AS kind,
            (SELECT count(*)::int FROM "serviceVisit" v
              WHERE v."visitTypeId" = t.id AND v."companyId" = t."companyId") AS visits
          FROM "serviceVisitType" t WHERE t.id = ${typeId} AND t."companyId" = ${f.companyId}
        `.execute(f.db);
        expect(rows).toEqual([
          first === "visit"
            ? { kind: "Service", visits: 1 }
            : { kind: "Installation", visits: 0 }
        ]);
      } finally {
        release.resolve();
        await holding?.catch(() => undefined);
        await running?.catch(() => undefined);
        await holder.destroy();
        await writer.destroy();
        await f.cleanup();
      }
    }
  );
}
