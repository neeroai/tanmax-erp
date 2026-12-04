// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { reconcileSaeOrder } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";
import { connectLocalTestDatabase } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest("SAE snapshots require an existing, unique company mapping and reject replay", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const otherOrder = `${other.prefix}-order`;
  const fact = { salesOrderId: orderId, folio: "P1", orderType: "unico", productionComplete: true, cancelled: false, openRequestIds: [] };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{}'::json)`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Draft', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt", "createdBy")
        VALUES (${f.companyId}, ${orderId}, 'P1', 'other', false, true, '{}', '-infinity', ${USER})`.execute(trx);
    });
    await seed(other, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${otherOrder}, 'B', ${other.customerId}, 'USD', 1, ${other.locationId}, 'Draft', ${other.companyId}, ${USER})`.execute(trx);
    });

    const apply = (facts: unknown, age = "1 minute", complete = true) =>
      sql<{ applied: boolean }>`SELECT service_sae_apply_snapshot(${f.companyId},
        clock_timestamp() - ${age}::interval, ${complete}, ${JSON.stringify(facts)}::jsonb) AS applied`.execute(f.db);
    expect((await apply([fact])).rows[0]?.applied).toBe(true);
    const status = () => sql<{ state: string }>`SELECT service_sae_eligibility(${f.companyId}, ${orderId}) AS state`.execute(f.db);
    expect((await status()).rows[0]?.state).toBe("eligible");
    expect((await apply([{ ...fact, cancelled: true }], "2 minutes")).rows[0]?.applied).toBe(false);
    expect((await apply([], "2 minutes", false)).rows[0]?.applied).toBe(false);
    expect((await status()).rows[0]?.state).toBe("eligible");
    await expect(apply([{ ...fact, folio: "WRONG" }], "30 seconds")).rejects.toThrow(/not reconciled/);
    await expect(apply([{ ...fact, salesOrderId: otherOrder }], "30 seconds")).rejects.toThrow(/not in the company/);
    await expect(apply([fact, fact], "30 seconds")).rejects.toThrow(/Ambiguous/);
    expect((await status()).rows[0]?.state).toBe("eligible");

    await expect(f.db.transaction().execute(async (trx) => {
      await sql`SET LOCAL ROLE authenticated`.execute(trx);
      await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp(), false, '[]'::jsonb)`.execute(trx);
    })).rejects.toThrow(/service role only|permission denied/i);
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});

databaseTest("reconciliation cannot map one SAE folio to two orders or another company", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const first = `${f.prefix}-order-a`;
  const second = `${f.prefix}-order-b`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${first}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER}),
               (${second}, 'B', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
    });
    const args = { companyId: f.companyId, orderId: first, folio: "P1", userId: USER };
    const mapping = await reconcileSaeOrder(f.db, args);
    expect(mapping?.id).toBeTruthy();
    expect(await reconcileSaeOrder(f.db, args)).toEqual(mapping);
    expect(await reconcileSaeOrder(f.db, { ...args, orderId: second })).toBeNull();
    expect(await reconcileSaeOrder(f.db, { ...args, folio: "P2" })).toBeNull();
    expect(await reconcileSaeOrder(f.db, { ...args, companyId: other.companyId })).toBeNull();
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});

databaseTest("expired SAE data blocks a direct installation write", async () => {
  const f = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-type`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{"maxAgeSeconds":900}'::json)`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Install', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt", "createdBy")
        VALUES (${f.companyId}, ${orderId}, 'P1', 'unico', true, false, '{}', '-infinity', ${USER})`.execute(trx);
    });
    const fact = { salesOrderId: orderId, folio: "P1", orderType: "unico", productionComplete: true, cancelled: false, openRequestIds: [] };
    await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp() - interval '16 minutes', true, ${JSON.stringify([fact])}::jsonb)`.execute(f.db);
    await expect(sql`INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(f.db)).rejects.toThrow(/VISIT_SAE_UNKNOWN/);
  } finally {
    await f.cleanup();
  }
});

databaseTest("only the reconciled request being converted can stop blocking its own installation", async () => {
  const f = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-type`;
  const requestId = `${f.prefix}-request`;
  const secondRequest = `${f.prefix}-other-request`;
  const externalId = "11111111-1111-4111-8111-111111111111";
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{}'::json)`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Install', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt", "createdBy")
        VALUES (${f.companyId}, ${orderId}, 'P1', 'unico', true, false, '{}', '-infinity', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", "salesOrderId", source, "requesterType", "requesterId", description, status, "idempotencyKey", "requestPayload", "createdBy")
        VALUES (${requestId}, ${f.companyId}, ${f.customerId}, ${typeId}, ${orderId}, 'legacy', 'customer', ${USER}, 'Install', 'accepted', 'one', '{}'::jsonb, ${USER})`.execute(trx);
    });
    const fact = { salesOrderId: orderId, folio: "P1", orderType: "unico", productionComplete: true, cancelled: false, openRequestIds: [externalId] };
    await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp() - interval '1 minute', true, ${JSON.stringify([fact])}::jsonb)`.execute(f.db);
    const status = () => sql<{ state: string }>`SELECT service_sae_eligibility(${f.companyId}, ${orderId}) AS state`.execute(f.db);
    expect((await status()).rows[0]?.state).toBe("unknown");
    await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId", "requestId", "externalRequestId", "createdBy")
      VALUES (${f.companyId}, ${requestId}, ${externalId}::uuid, ${USER})`.execute(f.db);
    expect((await status()).rows[0]?.state).toBe("ineligible");

    const accept = (abort: boolean) => f.db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM "salesOrder" WHERE id = ${orderId} AND "companyId" = ${f.companyId} FOR UPDATE`.execute(trx);
      await sql`UPDATE "serviceVisitRequest" SET status = 'converted' WHERE id = ${requestId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      if (abort) throw new Error("rollback");
    });
    await expect(accept(true)).rejects.toThrow("rollback");
    expect((await status()).rows[0]?.state).toBe("ineligible");

    await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", "salesOrderId", source, "requesterType", "requesterId", description, status, "idempotencyKey", "requestPayload", "createdBy")
      VALUES (${secondRequest}, ${f.companyId}, ${f.customerId}, ${typeId}, ${orderId}, 'legacy', 'customer', ${USER}, 'Install', 'submitted', 'two', '{}'::jsonb, ${USER})`.execute(f.db);
    await expect(accept(false)).rejects.toThrow(/VISIT_ORDER_NOT_READY/);
    await sql`DELETE FROM "serviceVisitRequest" WHERE id = ${secondRequest} AND "companyId" = ${f.companyId}`.execute(f.db);
    await expect(accept(false)).resolves.toBeUndefined();
  } finally {
    await f.cleanup();
  }
});

databaseTest("approval rechecks the snapshot after a concurrent SAE cancellation commits", async () => {
  const f = await alwaysPostFixture();
  const holder = await connectLocalTestDatabase();
  const writer = await connectLocalTestDatabase();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-type`;
  const visitId = `${f.prefix}-visit`;
  let signalHeld!: () => void;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { signalHeld = resolve; });
  const released = new Promise<void>((resolve) => { release = resolve; });
  let holding: Promise<void> | undefined;
  let scheduling: Promise<unknown> | undefined;
  let settled = false;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{}'::json)`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Install', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt", "createdBy")
        VALUES (${f.companyId}, ${orderId}, 'P1', 'unico', true, false, '{}', '-infinity', ${USER})`.execute(trx);
    });
    const fact = { salesOrderId: orderId, folio: "P1", orderType: "unico", productionComplete: true, cancelled: false, openRequestIds: [] };
    await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp() - interval '2 minutes', true, ${JSON.stringify([fact])}::jsonb)`.execute(f.db);
    await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${visitId}, ${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(f.db);
    const holderPid = await backendPid(holder);
    const writerPid = await backendPid(writer);
    holding = holder.transaction().execute(async (trx) => {
      await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp() - interval '1 minute', true,
        ${JSON.stringify([{ ...fact, cancelled: true }])}::jsonb)`.execute(trx);
      signalHeld();
      await released;
    });
    void holding.catch(() => undefined);
    await Promise.race([held, holding]);
    scheduling = sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(writer);
    void scheduling.then(() => { settled = true; }, () => { settled = true; });
    await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
    release();
    await holding;
    await expect(scheduling).rejects.toThrow(/VISIT_ORDER_NOT_READY/);
    // Cancellation remains possible even with ineligible SAE data.
    await sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Cancelled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
  } finally {
    release();
    await holding?.catch(() => undefined);
    await scheduling?.catch(() => undefined);
    await holder.destroy();
    await writer.destroy();
    await f.cleanup();
  }
});

databaseTest("an unrecognized eligibility result fails closed", async () => {
  const f = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-type`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Install', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
    });
    await expect(f.db.transaction().execute(async (trx) => {
      // Only the eligibility result is replaced, inside a rolled-back test
      // transaction; the real visit trigger and write execute unchanged.
      await sql`CREATE OR REPLACE FUNCTION service_sae_eligibility(p_company_id text, p_order_id text)
        RETURNS text LANGUAGE sql SET search_path = public AS $$ SELECT 'unexpected'::text $$`.execute(trx);
      await sql`SAVEPOINT sae_guard_probe`.execute(trx);
      try {
        await expect(sql`INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx)).rejects.toThrow(/VISIT_SAE_UNKNOWN/);
      } finally {
        await sql`ROLLBACK TO SAVEPOINT sae_guard_probe`.execute(trx);
      }
      throw new Error("rollback probe");
    })).rejects.toThrow("rollback probe");
  } finally {
    await f.cleanup();
  }
});

databaseTest("approval refuses a snapshot that expired after the provisional visit was created", async () => {
  const f = await alwaysPostFixture();
  const orderId = `${f.prefix}-order`;
  const typeId = `${f.prefix}-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{}'::json)`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'A', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Install', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt", "createdBy")
        VALUES (${f.companyId}, ${orderId}, 'P1', 'unico', true, false, '{}', '-infinity', ${USER})`.execute(trx);
    });
    const fact = { salesOrderId: orderId, folio: "P1", orderType: "unico", productionComplete: true, cancelled: false, openRequestIds: [] };
    await sql`SELECT service_sae_apply_snapshot(${f.companyId}, clock_timestamp() - interval '2 minutes', true, ${JSON.stringify([fact])}::jsonb)`.execute(f.db);
    await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "salesOrderId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${visitId}, ${typeId}, ${f.customerId}, ${orderId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(f.db);
    await sql`UPDATE "companyIntegration" SET metadata = '{"maxAgeSeconds":60}'::json
      WHERE id = 'sae' AND "companyId" = ${f.companyId}`.execute(f.db);
    await expect(sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_SAE_UNKNOWN/);
  } finally {
    await f.cleanup();
  }
});
