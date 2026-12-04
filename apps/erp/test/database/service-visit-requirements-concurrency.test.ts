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

for (const requirement of ["checklist", "photo"] as const) {
  for (const first of ["requirement", "visit"] as const) {
    databaseTest(`${requirement} and reporting serialize when ${first} writes first`, async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const held = signal();
      const release = signal();
      const visitId = `${f.prefix}-requirements-visit`;
      const typeId = `${f.prefix}-requirements-type`;
      const photo = `${f.companyId}/service-visit/${visitId}/evidence/before/photo.png`;
      let holding: Promise<void> | undefined;
      let running: Promise<unknown> | undefined;
      let settled = false;
      try {
        await seed(f, async (trx) => {
          const policy = requirement === "checklist"
            ? { checklist: ["Inspect"], before: 0, after: 0, general: 0 }
            : { checklist: [], before: 1, after: 0, general: 0 };
          await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy","completionPolicy")
            VALUES (${typeId},'Service','Service',${f.companyId},${USER},${JSON.stringify(policy)}::jsonb)`.execute(trx);
          await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
            VALUES (${visitId},${typeId},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER}
            WHERE id=${visitId} AND "companyId"=${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"=${USER}
            WHERE id=${visitId} AND "companyId"=${f.companyId}`.execute(trx);
          await sql`INSERT INTO storage.buckets (id,name,public) VALUES (${f.companyId},${f.companyId},false) ON CONFLICT (id) DO NOTHING`.execute(trx);
          if (first === "visit") {
            if (requirement === "checklist") {
              await sql`SELECT service_visit_mark_checklist(${f.companyId},${visitId},0,true,${USER})`.execute(trx);
            } else {
              await sql`INSERT INTO storage.objects (bucket_id,name,metadata) VALUES (${f.companyId},${photo},'{"mimetype":"image/png"}')`.execute(trx);
            }
          }
        });
        await sql`SELECT set_config('storage.allow_delete_query','true',false)`.execute(holder);
        await sql`SELECT set_config('storage.allow_delete_query','true',false)`.execute(writer);
        const mutate = (db: typeof holder) => requirement === "checklist"
          ? sql`SELECT service_visit_mark_checklist(${f.companyId},${visitId},0,${first === "requirement"},${USER})`.execute(db)
          : first === "requirement"
            ? sql`INSERT INTO storage.objects (bucket_id,name,metadata) VALUES (${f.companyId},${photo},'{"mimetype":"image/png"}')`.execute(db)
            : sql`DELETE FROM storage.objects WHERE bucket_id=${f.companyId} AND name=${photo}`.execute(db);
        const report = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status='To Validate',"updatedBy"=${USER}
          WHERE id=${visitId} AND "companyId"=${f.companyId}`.execute(db);
        const holderPid = await backendPid(holder);
        const writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => {
          if (first === "requirement") await mutate(trx);
          else await report(trx);
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);
        running = first === "requirement" ? report(writer) : mutate(writer);
        void running.then(() => { settled = true; }, () => { settled = true; });
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        expect(settled).toBe(false);
        release.resolve();
        await holding;
        if (first === "requirement") await expect(running).resolves.toBeDefined();
        else await expect(running).rejects.toThrow(/VISIT_(TRANSITION|CLOSED)/);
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
