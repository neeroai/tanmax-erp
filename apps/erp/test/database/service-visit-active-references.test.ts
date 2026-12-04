// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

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
for (const target of ["type", "crew"] as const) {
  for (const first of ["visit", "deactivation"] as const) {
    databaseTest(
      `visit creation serializes with ${target} deactivation when ${first} writes first`,
      async () => {
        const f = await alwaysPostFixture(),
          holder = await connectLocalTestDatabase(),
          writer = await connectLocalTestDatabase();
        const type = `${f.prefix}-type`,
          crew = `${f.prefix}-crew`,
          visit = `${f.prefix}-visit`;
        const held = signal(),
          release = signal();
        let holding: Promise<void> | undefined,
          running: Promise<unknown> | undefined,
          settled = false;
        try {
          await seed(f, async (trx) => {
            await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(
              trx
            );
            await sql`INSERT INTO crew (id,name,"companyId","createdBy") VALUES (${crew},'Crew',${f.companyId},${USER})`.execute(
              trx
            );
          });
          const create = (db: typeof holder) =>
            sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${crew},${f.companyId},${USER})`.execute(
              db
            );
          const deactivate = (db: typeof holder) =>
            target === "type"
              ? sql`UPDATE "serviceVisitType" SET active=false WHERE id=${type} AND "companyId"=${f.companyId}`.execute(
                  db
                )
              : sql`UPDATE crew SET active=false WHERE id=${crew} AND "companyId"=${f.companyId}`.execute(
                  db
                );
          const holderPid = await backendPid(holder),
            writerPid = await backendPid(writer);
          holding = holder.transaction().execute(async (trx) => {
            if (first === "visit") await create(trx);
            else await deactivate(trx);
            held.resolve();
            await release.promise;
          });
          void holding.catch(() => undefined);
          await Promise.race([held.promise, holding]);
          running = first === "visit" ? deactivate(writer) : create(writer);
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
          if (first === "visit") {
            await expect(running).resolves.toBeDefined();
            await sql`UPDATE "serviceVisit" SET status='Scheduled' WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(
              f.db
            );
          } else
            await expect(running).rejects.toThrow(
              target === "type" ? /VISIT_TYPE_INACTIVE/ : /VISIT_CREW_INACTIVE/
            );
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
}

databaseTest(
  "backup mode retains historical visits using inactive references",
  async () => {
    const f = await alwaysPostFixture();
    const type = `${f.prefix}-type`,
      crew = `${f.prefix}-crew`,
      visit = `${f.prefix}-visit`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy",active) VALUES (${type},'Old','Service',${f.companyId},${USER},false)`.execute(
          trx
        );
        await sql`INSERT INTO crew (id,name,"companyId","createdBy",active) VALUES (${crew},'Old',${f.companyId},${USER},false)`.execute(
          trx
        );
        await sql`SET LOCAL app.backup_load='on'`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${crew},${f.companyId},${USER})`.execute(
          trx
        );
      });
      const row = await sql<{
        id: string;
      }>`SELECT id FROM "serviceVisit" WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      expect(row.rows).toEqual([{ id: visit }]);
    } finally {
      await f.cleanup();
    }
  }
);
