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

for (const scenario of [
  "two replacements",
  "replacement before cancel",
  "cancel before replacement",
  "approval before cancel",
  "request before field start",
  "field start before request"
] as const) {
  databaseTest(`${scenario} serializes and refuses the stale operation`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const held = signal();
    const release = signal();
    let holding: Promise<void> | undefined;
    let running: Promise<unknown> | undefined;
    let settled = false;
    const typeId = `${f.prefix}-race-type`;
    const visitId = `${f.prefix}-race-visit`;
    const orderId = `${f.prefix}-race-order`;

    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
        await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "companyId", "createdBy")
          VALUES (${orderId}, 'RACE-ORDER', ${f.customerId}, 'USD', 1, ${f.locationId},
            'Ready', ${f.companyId}, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot,
          "salesOrderId", "companyId", "createdBy") VALUES (${visitId}, ${typeId}, ${f.customerId},
          '2027-01-04', 'Morning', ${orderId}, ${f.companyId}, ${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status = 'Scheduled', "updatedBy" = ${USER}
          WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
        if (scenario === "approval before cancel") {
          await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot,
            "salesOrderId", "rescheduledFromId", "companyId", "createdBy")
            VALUES (${`${visitId}-first`}, ${typeId}, ${f.customerId}, '2027-01-05', 'Morning',
              ${orderId}, ${visitId}, ${f.companyId}, ${USER})`.execute(trx);
          await sql`INSERT INTO "approvalRequest" (id, "companyId", "documentType", "documentId", status,
            "requestedBy", "createdBy") VALUES (${`${visitId}-approval`}, ${f.companyId},
              'serviceVisit', ${`${visitId}-first`}, 'Pending', ${USER}, ${USER})`.execute(trx);
        }
      });
      const insertReplacement = (db: typeof holder, suffix: string) => sql`
        INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot,
          "salesOrderId", "rescheduledFromId", "companyId", "createdBy")
        VALUES (${`${visitId}-${suffix}`}, ${typeId}, ${f.customerId}, '2027-01-05', 'Morning',
          ${orderId}, ${visitId}, ${f.companyId}, ${USER})`.execute(db);
      const cancel = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Site closed', "updatedBy" = ${USER}
        WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(db);
      const start = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status = 'In Progress', "updatedBy" = ${USER}
        WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(db);
      const request = (db: typeof holder) => sql`INSERT INTO "approvalRequest"
        ("companyId", "documentType", "documentId", status, "requestedBy", "createdBy")
        VALUES (${f.companyId}, 'serviceVisit', ${visitId}, 'Pending', ${USER}, ${USER})`.execute(db);
      const first = async (db: typeof holder) => {
        switch (scenario) {
          case "two replacements":
          case "replacement before cancel": return insertReplacement(db, "first");
          case "cancel before replacement": return cancel(db);
          case "approval before cancel":
            await sql`SELECT id FROM "approvalRequest" WHERE id = ${`${visitId}-approval`} FOR UPDATE`.execute(db);
            await sql`UPDATE "serviceVisit" SET status = 'Scheduled', "updatedBy" = ${USER}
              WHERE id = ${`${visitId}-first`} AND "companyId" = ${f.companyId}`.execute(db);
            return sql`UPDATE "approvalRequest" SET status = 'Approved'
              WHERE id = ${`${visitId}-approval`}`.execute(db);
          case "request before field start": return request(db);
          case "field start before request": return start(db);
        }
      };
      const second = (db: typeof holder) => {
        switch (scenario) {
          case "two replacements":
          case "cancel before replacement": return insertReplacement(db, "second");
          case "replacement before cancel": return cancel(db);
          case "approval before cancel": return cancel(db);
          case "request before field start": return start(db);
          case "field start before request": return request(db);
        }
      };
      const holderPid = await backendPid(holder);
      const writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        await first(trx);
        held.resolve();
        await release.promise;
      });
      void holding.catch(() => undefined);
      await Promise.race([held.promise, holding]);
      running = second(writer);
      void running.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release.resolve();
      await holding;
      await expect(running).rejects.toThrow(
        scenario === "two replacements"
          ? /rescheduledFromId_key/
          : /VISIT_(TRANSITION|REPLACED_STARTED|CLOSED)/
      );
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
