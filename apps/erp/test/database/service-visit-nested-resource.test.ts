// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { lockVisitResources } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import {
  connectLocalTestDatabase,
  databaseTest
} from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest(
  "a nested crew member is a valid primary reservation resource",
  async () => {
    const f = await alwaysPostFixture();
    const actor = crypto.randomUUID(),
      resource = crypto.randomUUID();
    const root = `${f.prefix}-root`,
      child = `${f.prefix}-child`,
      crew = `${f.prefix}-crew`;
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    let release!: () => void;
    let signal!: () => void;
    const held = new Promise<void>((resolve) => {
      signal = resolve;
    });
    const wait = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding: Promise<void> | undefined;
    let removing: Promise<unknown> | undefined;
    try {
      await seed(f, async (trx) => {
        await sql`SET LOCAL session_replication_role=replica`.execute(trx);
        await sql`INSERT INTO "user" (id,email) VALUES (${actor},${`${actor}@synthetic.invalid`})`.execute(
          trx
        );
        await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-employee-type`},'Employee',${f.companyId})`.execute(
          trx
        );
        await sql`INSERT INTO employee (id,"employeeTypeId","companyId",active) VALUES (${actor},${`${f.prefix}-employee-type`},${f.companyId},true)`.execute(
          trx
        );
        await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${actor},${f.companyId},'employee')`.execute(
          trx
        );
        await sql`SET LOCAL session_replication_role=origin`.execute(trx);
        await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${root},'Root',${f.companyId}),(${child},'Nested',${f.companyId})`.execute(
          trx
        );
        await sql`INSERT INTO membership ("groupId","memberGroupId") VALUES (${root},${child})`.execute(
          trx
        );
        await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${child},${actor})`.execute(
          trx
        );
        await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew},'Crew',${root},${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisitResource" ("companyId","externalId","resourceType","employeeId","verifiedAt","createdBy") VALUES (${f.companyId},${resource}::uuid,'person',${actor},now(),${USER})`.execute(
          trx
        );
      });
      const check = () =>
        f.db.transaction().execute((trx) =>
          lockVisitResources(trx, f.companyId, {
            resourceIds: [resource],
            crewId: crew
          })
        );
      expect(await check()).toBe(true);
      const holderPid = await backendPid(holder),
        writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        expect(
          await lockVisitResources(trx, f.companyId, {
            resourceIds: [resource],
            crewId: crew
          })
        ).toBe(true);
        signal();
        await wait;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      let settled = false;
      removing =
        sql`DELETE FROM membership WHERE "groupId"=${child} AND "memberUserId"=${actor}`.execute(
          writer
        );
      void removing.then(
        () => {
          settled = true;
        },
        () => {
          settled = true;
        }
      );
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release();
      await holding;
      await removing;
      expect(await check()).toBe(false);
    } finally {
      release();
      await holding?.catch(() => undefined);
      await removing?.catch(() => undefined);
      await holder.destroy();
      await writer.destroy();
      await f.cleanup();
    }
  }
);
