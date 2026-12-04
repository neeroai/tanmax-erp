// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { inspectOfficeRequestKey, lockOfficeRequestKeys } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest("office request keys serialize across companies and operations", async () => {
  const first = await alwaysPostFixture();
  const second = await alwaysPostFixture();
  const holder = await connectLocalTestDatabase();
  const writer = await connectLocalTestDatabase();
  const key = crypto.randomUUID();
  let release!: () => void;
  let held!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  const acquired = new Promise<void>((resolve) => { held = resolve; });
  let holding: Promise<void> | undefined;
  let competing: Promise<unknown> | undefined;
  let settled = false;
  try {
    const type = `${first.prefix}-type`, request = `${first.prefix}-request`;
    await seed(first, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${first.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id,"companyId","customerId","visitTypeId",source,"requesterType","requesterId",description,"idempotencyKey","requestPayload","createdBy")
        VALUES (${request},${first.companyId},${first.customerId},${type},'backoffice','backoffice','synthetic','Request',${key},'{}'::jsonb,${USER})`.execute(trx);
    });
    const holderPid = await backendPid(holder), writerPid = await backendPid(writer);
    holding = holder.transaction().execute(async (trx) => {
      await lockOfficeRequestKeys(trx, [key]);
      expect(await inspectOfficeRequestKey(trx, first.companyId, "office_cancellation_submit", key)).toEqual({ historical: false, competing: false });
      await sql`INSERT INTO "serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
        VALUES (${first.companyId},${request},'employee','synthetic','office_cancellation_submit',${key},'{}'::jsonb,'{}'::jsonb,${USER})`.execute(trx);
      held();
      await released;
    });
    void holding.catch(() => undefined);
    await Promise.race([acquired, holding]);
    competing = writer.transaction().execute(async (trx) => {
      await lockOfficeRequestKeys(trx, [key]);
      return inspectOfficeRequestKey(trx, second.companyId, "office_reschedule_submit", key);
    });
    void competing.then(() => { settled = true; }, () => { settled = true; });
    await waitUntilBlocked(first.db, holderPid, writerPid, () => settled);
    expect(settled).toBe(false);
    release();
    await holding;
    expect(await competing).toEqual({ historical: false, competing: true });
  } finally {
    release();
    await holding?.catch(() => undefined);
    await competing?.catch(() => undefined);
    await holder.destroy();
    await writer.destroy();
    await first.cleanup();
    await second.cleanup();
  }
});
