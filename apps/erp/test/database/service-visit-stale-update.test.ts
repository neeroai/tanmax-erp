// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { updateServiceVisit } from "../../app/modules/service/service.service";
import { reportVisit } from "../../../mes/app/services/visits.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { postgrestTest } from "./fixtures/local-supabase";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest("a field update cannot write after the visit state changes", async () => {
  const f = await alwaysPostFixture();
  try {
    const typeId = `${f.prefix}-visit-type`;
    const visitId = `${f.prefix}-visit`;
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });

    const stale = await updateServiceVisit(f.db, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedStatus: "In Progress", set: { arrivedAt: "2027-01-04T15:00:00Z" }
    });
    expect(stale).toEqual({ ok: true, value: { updated: false } });
    const row = await sql<{ arrivedAt: Date | null }>`SELECT "arrivedAt" FROM "serviceVisit"
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(row.rows[0].arrivedAt).toBeNull();
  } finally {
    await f.cleanup();
  }
});

postgrestTest("ERP and MES preserve the first arrival when reporting concurrently", async (client) => {
  const f = await alwaysPostFixture();
  const holder = await connectLocalTestDatabase();
  const writer = await connectLocalTestDatabase();
  let release!: () => void;
  let held!: () => void;
  const ready = new Promise<void>((resolve) => { held = resolve; });
  const unlocked = new Promise<void>((resolve) => { release = resolve; });
  let transaction: Promise<void> | undefined;
  let erp: ReturnType<typeof updateServiceVisit> | undefined;
  let mes: ReturnType<typeof reportVisit> | undefined;
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'In Progress' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });
    const holderPid = await backendPid(holder);
    const writerPid = await backendPid(writer);
    transaction = holder.transaction().execute(async (trx) => {
      await sql`SELECT id FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId} FOR UPDATE`.execute(trx);
      held();
      await unlocked;
    });
    void transaction.catch(() => undefined);
    await Promise.race([ready, transaction]);
    erp = updateServiceVisit(writer, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedStatus: "In Progress", set: { arrivedAt: "2027-01-04T15:00:00Z" }
    });
    mes = reportVisit(client, {
      companyId: f.companyId, visitId, userId: USER,
      from: "In Progress", step: "arrive", reason: null
    });
    void erp.catch(() => undefined);
    void mes.catch(() => undefined);
    const deadline = performance.now() + 15_000;
    let bothWaiting = false;
    while (performance.now() < deadline) {
      const { rows } = await sql<{ count: number; writerBlocked: boolean }>`
        WITH RECURSIVE blocked(pid) AS (
          SELECT ${holderPid}::integer
          UNION
          SELECT activity.pid FROM pg_stat_activity activity
            JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
        )
        SELECT count(*)::int AS count, bool_or(pid = ${writerPid}) AS "writerBlocked"
        FROM blocked WHERE pid <> ${holderPid}`.execute(f.db);
      if (rows[0]!.count >= 2 && rows[0]!.writerBlocked) { bothWaiting = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(bothWaiting).toBe(true);
    release();
    await transaction;
    const [erpResult, mesResult] = await Promise.all([erp, mes]);
    expect(erpResult.ok).toBe(true);
    expect(mesResult.error).toBeNull();
    const erpWon = erpResult.ok && erpResult.value.updated;
    expect(Number(erpWon) + Number(!!mesResult.data)).toBe(1);
    const { rows } = await sql<{ hasArrival: boolean; erpTime: boolean }>`SELECT
      "arrivedAt" IS NOT NULL AS "hasArrival", "arrivedAt" = '2027-01-04T15:00:00Z'::timestamptz AS "erpTime"
      FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(rows).toEqual([{ hasArrival: true, erpTime: erpWon }]);

    const reset = () => sql`UPDATE "serviceVisit" SET "arrivedAt" = NULL
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    const readArrival = async () => (await sql<{ arrival: string | null }>`SELECT "arrivedAt"::text AS arrival
      FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db)).rows[0]!.arrival;
    const erpArrival = () => updateServiceVisit(writer, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedStatus: "In Progress", set: { arrivedAt: "2027-01-04T15:00:00Z" }
    });
    const mesArrival = () => reportVisit(client, {
      companyId: f.companyId, visitId, userId: USER,
      from: "In Progress", step: "arrive", reason: null
    });
    await reset();
    expect(await erpArrival()).toEqual({ ok: true, value: { updated: true } });
    const afterErp = await readArrival();
    const refusedMes = await mesArrival();
    expect(refusedMes.error).toBeNull();
    expect(refusedMes.data).toBeNull();
    expect(await readArrival()).toBe(afterErp);

    await reset();
    const acceptedMes = await mesArrival();
    expect(acceptedMes.error).toBeNull();
    expect(acceptedMes.data).toEqual({ id: visitId });
    const afterMes = await readArrival();
    expect(afterMes).not.toBeNull();
    expect(await erpArrival()).toEqual({ ok: true, value: { updated: false } });
    expect(await readArrival()).toBe(afterMes);
  } finally {
    release();
    await transaction?.catch(() => undefined);
    await erp?.catch(() => undefined);
    await mes?.catch(() => undefined);
    await holder.destroy();
    await writer.destroy();
    await f.cleanup();
  }
});

databaseTest("a concurrent transition cannot be overwritten from a stale state", async () => {
  const f = await alwaysPostFixture();
  const holder = await connectLocalTestDatabase();
  const writer = await connectLocalTestDatabase();
  let release!: () => void;
  let held!: () => void;
  const ready = new Promise<void>((resolve) => { held = resolve; });
  const unlocked = new Promise<void>((resolve) => { release = resolve; });
  let transaction: Promise<void> | undefined;
  let attempted: ReturnType<typeof updateServiceVisit> | undefined;
  let settled = false;
  try {
    const typeId = `${f.prefix}-visit-type`;
    const visitId = `${f.prefix}-visit`;
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });
    const holderPid = await backendPid(holder);
    const writerPid = await backendPid(writer);
    transaction = holder.transaction().execute(async (trx) => {
      await sql`UPDATE "serviceVisit" SET status = 'In Progress' WHERE id = ${visitId} AND "companyId" = ${f.companyId} AND status = 'Scheduled'`.execute(trx);
      held();
      await unlocked;
    });
    void transaction.catch(() => undefined);
    await Promise.race([ready, transaction]);
    attempted = updateServiceVisit(writer, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedStatus: "Scheduled", set: { status: "Not Done", reason: "Customer absent" }
    });
    void attempted.finally(() => { settled = true; }).catch(() => undefined);
    await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
    expect(settled).toBe(false);
    release();
    await transaction;
    expect(await attempted).toEqual({ ok: true, value: { updated: false } });
    const result = await sql<{ status: string }>`SELECT status FROM "serviceVisit"
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(result.rows[0].status).toBe("In Progress");
  } finally {
    release();
    await transaction?.catch(() => undefined);
    await attempted?.catch(() => undefined);
    await holder.destroy();
    await writer.destroy();
    await f.cleanup();
  }
});
