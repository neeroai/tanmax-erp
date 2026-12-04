// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const change of ["active", "type"] as const) {
  for (const first of ["review", "change"] as const) {
    databaseTest(`${change} change and visit review serialize when ${first} wins`, async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const visit = `${f.prefix}-review-visit`, type = `${f.prefix}-review-type`;
      const admin = `${f.prefix}-admin`, technician = `${f.prefix}-technician`;
      let ready!: () => void; let release!: () => void;
      const held = new Promise<void>((resolve) => { ready = resolve; });
      const released = new Promise<void>((resolve) => { release = resolve; });
      let holding: Promise<void> | undefined; let running: Promise<unknown> | undefined; let settled = false;
      try {
        await seed(f, async (trx) => {
          await sql`SET LOCAL session_replication_role=replica`.execute(trx);
          await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES
            (${admin},'Admin',${f.companyId},'Admin'),(${technician},'Technician',${f.companyId},NULL)`.execute(trx);
          await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${USER},${f.companyId},${admin},true)`.execute(trx);
          await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${USER},${f.companyId},'employee')`.execute(trx);
          await sql`SET LOCAL session_replication_role=origin`.execute(trx);
          await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
          await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES
            (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now(),"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='To Validate',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
        });
        const review = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status='Completed',"validatedBy"=${USER},"validatedAt"=now(),"updatedBy"=${USER}
          WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(db);
        const alter = (db: typeof holder) => change === "active"
          ? sql`UPDATE employee SET active=false WHERE id=${USER} AND "companyId"=${f.companyId}`.execute(db)
          : sql`UPDATE employee SET "employeeTypeId"=${technician} WHERE id=${USER} AND "companyId"=${f.companyId}`.execute(db);
        const holderPid = await backendPid(holder), writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => { if (first === "review") await review(trx); else await alter(trx); ready(); await released; });
        void holding.catch(() => undefined);
        await Promise.race([held, holding]);
        running = first === "review" ? alter(writer) : review(writer);
        void running.then(() => { settled = true; }, () => { settled = true; });
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        release(); await holding;
        if (first === "review") await expect(running).resolves.toBeDefined();
        else await expect(running).rejects.toThrow(/VISIT_REVIEWER_ROLE/);
      } finally {
        release(); await holding?.catch(() => undefined); await running?.catch(() => undefined);
        await holder.destroy(); await writer.destroy(); await f.cleanup();
      }
    });
  }
}
