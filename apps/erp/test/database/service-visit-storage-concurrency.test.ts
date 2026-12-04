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

for (const action of ["insert", "update", "delete"] as const) {
  for (const first of ["storage", "visit"] as const) {
    databaseTest(`${action} of evidence and reporting serialize when ${first} writes first`, async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const held = signal();
      const release = signal();
      const visitId = `${f.prefix}-storage-visit`;
      const typeId = `${f.prefix}-storage-type`;
      const file = `${f.companyId}/service-visit/${visitId}/photo.png`;
      const renamed = `${f.companyId}/service-visit/${visitId}/renamed.png`;
      let holding: Promise<void> | undefined;
      let running: Promise<unknown> | undefined;
      let settled = false;
      try {
        await seed(f, async (trx) => {
          await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
            VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
          await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
            VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status = 'Scheduled', "updatedBy" = ${USER}
            WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status = 'In Progress', "arrivedAt" = NOW(), "updatedBy" = ${USER}
            WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
          await sql`INSERT INTO storage.buckets (id, name, public) VALUES (${f.companyId}, ${f.companyId}, false)
            ON CONFLICT (id) DO NOTHING`.execute(trx);
          if (action !== "insert") {
            await sql`INSERT INTO storage.objects (bucket_id, name) VALUES (${f.companyId}, ${file})`.execute(trx);
          }
        });
        await sql`SELECT set_config('storage.allow_delete_query', 'true', false)`.execute(holder);
        await sql`SELECT set_config('storage.allow_delete_query', 'true', false)`.execute(writer);
        const fileWrite = (db: typeof holder) => {
          switch (action) {
            case "insert": return sql`INSERT INTO storage.objects (bucket_id, name) VALUES (${f.companyId}, ${file})`.execute(db);
            case "update": return sql`UPDATE storage.objects SET name = ${renamed} WHERE bucket_id = ${f.companyId} AND name = ${file}`.execute(db);
            case "delete": return sql`DELETE FROM storage.objects WHERE bucket_id = ${f.companyId} AND name = ${file}`.execute(db);
          }
        };
        const report = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status = 'To Validate', "updatedBy" = ${USER}
          WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(db);
        const holderPid = await backendPid(holder);
        const writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => {
          if (first === "storage") await fileWrite(trx);
          else await report(trx);
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);
        running = first === "storage" ? report(writer) : fileWrite(writer);
        void running.then(() => { settled = true; }, () => { settled = true; });
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        expect(settled).toBe(false);
        release.resolve();
        await holding;
        if (first === "storage") await expect(running).resolves.toBeDefined();
        else await expect(running).rejects.toThrow(/VISIT_CLOSED/);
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
