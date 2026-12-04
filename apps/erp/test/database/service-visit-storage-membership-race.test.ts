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

for (const first of ["membership", "upload"] as const) {
  databaseTest(
    `storage upload and crew removal serialize when ${first} writes first`,
    async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const actor = crypto.randomUUID();
      const employeeType = `${f.prefix}-employee-type`;
      const group = `${f.prefix}-storage-group`;
      const crew = `${f.prefix}-storage-crew`;
      const type = `${f.prefix}-storage-type`;
      const visit = `${f.prefix}-storage-visit`;
      const object = `${f.companyId}/service-visit/${visit}/images/example.png`;
      const held = signal(),
        release = signal();
      let holding: Promise<void> | undefined,
        writing: Promise<unknown> | undefined;
      let settled = false;
      try {
        await sql`GRANT USAGE ON SCHEMA storage TO authenticated`.execute(f.db);
        await sql`GRANT SELECT ON "serviceVisit" TO authenticated`.execute(
          f.db
        );
        await seed(f, async (trx) => {
          await sql`SET LOCAL session_replication_role=replica`.execute(trx);
          await sql`INSERT INTO "user" (id,email) VALUES (${actor},${`${actor}@synthetic.invalid`})`.execute(
            trx
          );
          await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${employeeType},'Employee',${f.companyId})`.execute(
            trx
          );
          await sql`INSERT INTO employee (id,"employeeTypeId","companyId",active) VALUES (${actor},${employeeType},${f.companyId},true)`.execute(
            trx
          );
          await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${actor},${f.companyId},'employee')`.execute(
            trx
          );
          await sql`SET LOCAL session_replication_role=origin`.execute(trx);
          await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${group},'Field',${f.companyId})`.execute(
            trx
          );
          await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${group},${actor})`.execute(
            trx
          );
          await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew},'Field',${group},${f.companyId},${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visit},${type},${f.customerId},'2099-01-05','Morning',${crew},${f.companyId},${USER})`.execute(
            trx
          );
          await sql`UPDATE "serviceVisit" SET status='Scheduled' WHERE id=${visit}`.execute(
            trx
          );
          await sql`UPDATE "serviceVisit" SET status='In Progress' WHERE id=${visit}`.execute(
            trx
          );
        });
        const upload = async (db: typeof holder) =>
          db.transaction().execute(async (trx) => {
            await sql`SELECT set_config('request.jwt.claims',${JSON.stringify({ sub: actor, role: "authenticated" })},true)`.execute(
              trx
            );
            await sql`SET LOCAL ROLE authenticated`.execute(trx);
            await sql`INSERT INTO storage.objects (bucket_id,name) VALUES (${f.companyId},${object})`.execute(
              trx
            );
          });
        const remove = (db: typeof holder) =>
          sql`DELETE FROM membership WHERE "groupId"=${group} AND "memberUserId"=${actor}`.execute(
            db
          );
        const holderPid = await backendPid(holder),
          writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => {
          if (first === "membership") await remove(trx);
          else {
            await sql`SELECT set_config('request.jwt.claims',${JSON.stringify({ sub: actor, role: "authenticated" })},true)`.execute(
              trx
            );
            await sql`SET LOCAL ROLE authenticated`.execute(trx);
            await sql`INSERT INTO storage.objects (bucket_id,name) VALUES (${f.companyId},${object})`.execute(
              trx
            );
          }
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);
        writing = first === "membership" ? upload(writer) : remove(writer);
        void writing.then(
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
        if (first === "membership")
          await expect(writing).rejects.toMatchObject({ code: "42501" });
        else await expect(writing).resolves.toBeDefined();
        const rows = await sql<{
          n: number;
        }>`SELECT count(*)::int AS n FROM storage.objects WHERE bucket_id=${f.companyId} AND name=${object}`.execute(
          f.db
        );
        expect(rows.rows[0]?.n).toBe(first === "upload" ? 1 : 0);
      } finally {
        release.resolve();
        await holding?.catch(() => undefined);
        await writing?.catch(() => undefined);
        await holder.destroy();
        await writer.destroy();
        await f.cleanup();
      }
    }
  );
}
