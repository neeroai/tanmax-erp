// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { getCrewIdsOfUser, getCrewMembers, getVisitCrewUserIds } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const configured of [true, false]) for (const first of ["membership", "visit"] as const) {
  databaseTest(`nested crew assignment and booking serialize with ${configured ? "exact" : "symbolic"} slots when ${first} wins`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const authenticated = await connectLocalTestDatabase();
    const staff = crypto.randomUUID();
    const editor = crypto.randomUUID();
    const type = `${f.prefix}-nested-type`;
    const groups = ["one", "two", "leaf"].map((name) => `${f.prefix}-${name}`);
    const crews = ["one", "two"].map((name) => `${f.prefix}-crew-${name}`);
    const visits = ["one", "two"].map((name) => `${f.prefix}-visit-${name}`);
    let ready!: () => void;
    let release!: () => void;
    const held = new Promise<void>((resolve) => { ready = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    let holding: Promise<void> | undefined;
    let writing: Promise<unknown> | undefined;
    let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`SET LOCAL session_replication_role=replica`.execute(trx);
        await sql`INSERT INTO "user" (id,email) VALUES (${staff},${`${staff}@synthetic.invalid`})`.execute(trx);
        await sql`INSERT INTO "user" (id,email) VALUES (${editor},${`${editor}@synthetic.invalid`})`.execute(trx);
        await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${staff},${f.companyId},'employee')`.execute(trx);
        await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${editor},${f.companyId},'employee')`.execute(trx);
        await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy")
          VALUES (${f.companyId},${editor},'Users','users.groups','Edit',${USER})`.execute(trx);
        await sql`INSERT INTO "group" (id,name,"companyId","isIdentityGroup") VALUES (${staff},'Identity',NULL,true)`.execute(trx);
        await sql`SET LOCAL session_replication_role=origin`.execute(trx);
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
        if (configured) await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId",timezone,"morningStart","morningEnd","afternoonStart","afternoonEnd","dayStart","dayEnd","createdBy")
          VALUES (${f.companyId},'UTC','09:00','10:00','10:00','11:00','09:00','11:00',${USER})`.execute(trx);
        await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${groups[0]},'One',${f.companyId}),(${groups[1]},'Two',${f.companyId}),(${groups[2]},'Leaf',${f.companyId})`.execute(trx);
        await sql`INSERT INTO membership ("groupId","memberGroupId") VALUES (${groups[0]},${groups[2]}),(${groups[2]},${staff})`.execute(trx);
        await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${groups[2]},${USER})`.execute(trx);
        await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES
          (${crews[0]},'One',${groups[0]},${f.companyId},${USER}),(${crews[1]},'Two',${groups[1]},${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
          VALUES (${visits[0]},${type},${f.customerId},'2099-01-05','Morning',${crews[0]},${f.companyId},${USER})`.execute(trx);
      });
      expect(await getCrewMembers(f.db, f.companyId)).toContainEqual({ crewId: crews[0], userId: staff });
      expect(await getCrewIdsOfUser(f.db, f.companyId, staff)).toEqual([crews[0]]);
      expect(await getVisitCrewUserIds(f.db, f.companyId, visits[0])).toEqual([staff]);
      await f.db.transaction().execute(async (trx) => {
        await sql`GRANT USAGE ON SCHEMA public TO authenticated`.execute(trx);
        await sql`GRANT SELECT ON "serviceVisit" TO authenticated`.execute(trx);
        await sql`SELECT set_config('request.jwt.claim.sub',${staff},true)`.execute(trx);
        await sql`SET LOCAL ROLE authenticated`.execute(trx);
        const visible = await sql<{ id: string }>`SELECT public.service_visit_my_crew_ids(${f.companyId}) AS id`.execute(trx);
        expect(visible.rows).toEqual([{ id: crews[0] }]);
        const members = await sql<{ id: string }>`SELECT public.service_visit_crew_member_ids(${f.companyId},${crews[0]}) AS id`.execute(trx);
        expect(members.rows.map((row) => row.id).sort()).toEqual([staff, USER].sort());
        const visitsVisible = await sql<{ id: string }>`SELECT id FROM "serviceVisit" WHERE id=${visits[0]}`.execute(trx);
        expect(visitsVisible.rows).toEqual([{ id: visits[0] }]);
        await sql`SAVEPOINT foreign_company`.execute(trx);
        await expect(sql`SELECT public.service_visit_my_crew_ids('foreign-company')`.execute(trx))
          .rejects.toMatchObject({ code: "42501" });
        await sql`ROLLBACK TO SAVEPOINT foreign_company`.execute(trx);
      });
      const addMember = (db: typeof holder) => sql`INSERT INTO membership ("groupId","memberGroupId") VALUES (${groups[1]},${groups[2]})`.execute(db);
      const addVisit = (db: typeof holder) => sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy")
        VALUES (${visits[1]},${type},${f.customerId},'2099-01-05','Morning',${crews[1]},${f.companyId},${USER})`.execute(db);
      const holderPid = await backendPid(holder), writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        if (first === "membership") await addMember(trx); else await addVisit(trx);
        ready();
        await released;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      writing = first === "membership" ? addVisit(writer) : addMember(writer);
      void writing.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release();
      await holding;
      await expect(writing).rejects.toMatchObject({ code: "23P01" });
      if (first === "visit") {
        // The editor is not in either crew. The capacity trigger must still
        // inspect every member, not just the authenticated caller.
        await sql`GRANT USAGE ON SCHEMA public TO authenticated`.execute(f.db);
        await sql`GRANT SELECT, INSERT ON membership TO authenticated`.execute(f.db);
        await sql`GRANT USAGE ON SEQUENCE membership_id_seq TO authenticated`.execute(f.db);
        await sql`GRANT SELECT ON "group" TO authenticated`.execute(f.db);
        await sql`SELECT set_config('request.jwt.claim.sub',${editor},false)`.execute(authenticated);
        await sql`SET ROLE authenticated`.execute(authenticated);
        await expect(addMember(authenticated)).rejects.toMatchObject({ code: "23P01" });
      }
    } finally {
      release();
      await holding?.catch(() => undefined);
      await writing?.catch(() => undefined);
      await holder.destroy();
      await writer.destroy();
      await authenticated.destroy();
      await f.cleanup();
    }
  });
}
