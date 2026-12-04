// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const provenance of ["reservation", "appointment"] as const) {
for (const first of ["import", "start"] as const) {
  databaseTest(`${provenance} provenance and field start serialize when ${first} wins`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const visit = `${f.prefix}-historical-visit`;
    const type = `${f.prefix}-historical-type`;
    let ready!: () => void; let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    let holding: Promise<void> | undefined; let running: Promise<unknown> | undefined; let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
          VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
      });
      const insert = (db: typeof holder) => provenance === "reservation"
        ? sql`INSERT INTO "serviceVisitReservation" ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"sourceSnapshot","createdBy")
            VALUES (${f.companyId},${visit},'legacy-citas',gen_random_uuid(),'scheduled','2027-01-04T09:00Z','2027-01-04T10:00Z','UTC','{"synthetic":true}',${USER})`.execute(db)
        : sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId","serviceVisitId","externalId","legacySnapshot","createdBy",provenance)
            VALUES (${f.companyId},${visit},gen_random_uuid(),'{"synthetic":true}',${USER},'legacy-import')`.execute(db);
      const start = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(db);
      const holderPid = await backendPid(holder); const writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        if (first === "import") await insert(trx); else await start(trx);
        ready(); await released;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      running = first === "import" ? start(writer) : insert(writer);
      void running.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      release(); await holding;
      if (first === "import") {
        await running;
        await expect(sql`UPDATE "serviceVisit" SET status='To Validate',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(f.db))
          .rejects.toThrow(/VISIT_HISTORICAL_POLICY_PENDING/);
      } else {
        await expect(running).rejects.toThrow(/VISIT_TRANSITION/);
      }
    } finally {
      release(); await holding?.catch(() => undefined); await running?.catch(() => undefined);
      await holder.destroy(); await writer.destroy(); await f.cleanup();
    }
  });
}
}
