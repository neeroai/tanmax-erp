// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { approveRequest } from "@tanmax/plataforma/approvals.server";
import { expect } from "vitest";
import { withdrawServiceVisit } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const first of ["approval", "withdrawal"] as const) {
  databaseTest(`${first} first cannot leave an approval on a cancelled visit`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const type = `${f.prefix}-type`, visit = `${f.prefix}-visit`;
    let started!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => { started = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    let holding: Promise<void> | undefined;
    let running: Promise<unknown> | undefined;
    let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
          VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
      });
      const insertApproval = (db: typeof holder) => sql`INSERT INTO "approvalRequest" ("companyId","documentType","documentId",status,"requestedBy","createdBy")
        VALUES (${f.companyId},'serviceVisit',${visit},'Pending',${USER},${USER})`.execute(db);
      const withdraw = (db: typeof holder) => sql`UPDATE "serviceVisit" SET status='Cancelled',reason='Withdrawn',"updatedBy"=${USER}
        WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(db);
      const holderPid = await backendPid(holder), writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        if (first === "approval") await insertApproval(trx);
        else await withdraw(trx);
        started();
        await released;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      running = first === "approval"
        ? withdrawServiceVisit(writer, { companyId: f.companyId, serviceVisitId: visit, userId: USER, reason: "Withdrawn" })
        : insertApproval(writer);
      void running.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release();
      await holding;
      if (first === "approval") expect(await running).toMatchObject({ ok: false });
      else await expect(running).rejects.toThrow(/VISIT_TRANSITION/);
      const state = await sql<{ status: string; approvals: number }>`SELECT v.status::text,
        (SELECT count(*)::int FROM "approvalRequest" a WHERE a."companyId"=v."companyId" AND a."documentType"='serviceVisit'
          AND a."documentId"=v.id AND a.status='Pending') AS approvals
        FROM "serviceVisit" v WHERE v.id=${visit} AND v."companyId"=${f.companyId}`.execute(f.db);
      expect(state.rows).toEqual([first === "approval" ? { status: "Scheduled", approvals: 1 } : { status: "Cancelled", approvals: 0 }]);
    } finally {
      release();
      await holding?.catch(() => undefined);
      await running?.catch(() => undefined);
      await holder.destroy();
      await writer.destroy();
      await f.cleanup();
    }
  });
}

for (const first of ["approval", "withdrawal"] as const) {
  databaseTest(`${first} first serializes a decision against withdrawal`, async () => {
    const f = await alwaysPostFixture();
    const holder = await connectLocalTestDatabase();
    const writer = await connectLocalTestDatabase();
    const type = `${f.prefix}-type`, visit = `${f.prefix}-visit`, approval = `${f.prefix}-approval`;
    let started!: () => void, release!: () => void;
    const held = new Promise<void>((resolve) => { started = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    let holding: Promise<void> | undefined, running: Promise<unknown> | undefined;
    let settled = false;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
        await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
        await sql`INSERT INTO "approvalRequest" (id,"companyId","documentType","documentId",status,"requestedBy","createdBy","requestNotes") VALUES (${approval},${f.companyId},'serviceVisit',${visit},'Pending',${USER},${USER},'Cancel')`.execute(trx);
      });
      const holderPid = await backendPid(holder), writerPid = await backendPid(writer);
      holding = holder.transaction().execute(async (trx) => {
        if (first === "approval") {
          expect(await approveRequest(trx, approval, USER)).toEqual({ error: null });
        } else {
          await sql`UPDATE "approvalRequest" SET status='Cancelled',"updatedBy"=${USER} WHERE id=${approval} AND "companyId"=${f.companyId}`.execute(trx);
          await sql`UPDATE "serviceVisit" SET status='Cancelled',reason='Withdrawn',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
        }
        started();
        await released;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      running = first === "approval"
        ? withdrawServiceVisit(writer, { companyId: f.companyId, serviceVisitId: visit, userId: USER, reason: "Withdrawn" })
        : approveRequest(writer, approval, USER);
      void running.then(() => { settled = true; }, () => { settled = true; });
      await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
      expect(settled).toBe(false);
      release();
      await holding;
      const outcome = await running;
      if (first === "approval") expect(outcome).toMatchObject({ ok: false });
      else expect(outcome).toMatchObject({ error: { code: "not-pending" } });
      const state = await sql<{ visit: string; approval: string }>`SELECT v.status::text AS visit,a.status::text AS approval
        FROM "serviceVisit" v JOIN "approvalRequest" a ON a."companyId"=v."companyId" AND a."documentId"=v.id
        WHERE v.id=${visit} AND v."companyId"=${f.companyId}`.execute(f.db);
      expect(state.rows).toEqual([{ visit: "Cancelled", approval: first === "approval" ? "Approved" : "Cancelled" }]);
    } finally {
      release();
      await holding?.catch(() => undefined);
      await running?.catch(() => undefined);
      await holder.destroy();
      await writer.destroy();
      await f.cleanup();
    }
  });
}
