// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Runs against the local stack; skipped without one. Releasing a pedido to SAE
// is a money operation: the Full level of the orders page, not Edit.

import { createServiceContext } from "@carbon/api/service-fn.server";
import { sql } from "kysely";
import { expect, vi } from "vitest";
import { pageClaims } from "../page-claims";
import { client, fixture, test } from "./fixtures/purchasing";

vi.hoisted(() => {
  process.env.CARBON_EDITION = "enterprise";
});

const sales = await import("../../app/modules/sales/sales.server");

type Fixture = Awaited<ReturnType<typeof fixture>>;

async function withApprovedOrder(run: (f: Fixture, orderId: string) => Promise<void>) {
  const f = await fixture();
  const orderId = `${f.ids.order}-so`;
  const customerId = `${f.ids.order}-customer`;
  const sourceId = `${f.ids.order}-source`;
  try {
    await f.db.transaction().execute(async (trx) => {
      await sql`SET LOCAL "app.sync_in_progress" = 'true'`.execute(trx);
      await sql`
        INSERT INTO "customer" (id, name, "companyId", "createdBy")
        VALUES (${customerId}, 'Customer', ${f.companyId}, 'system')`.execute(trx);
      await sql`
        INSERT INTO "saeSource" (id, "companyId", name, "serverFingerprint", "databaseName")
        VALUES (${sourceId}, ${f.companyId}, 'Main', ${`srv-${sourceId}`}, 'Sae7')`.execute(trx);
      await sql`
        INSERT INTO "saeKey" ("companyId", "sourceId", "recordType", "recordId", "saeKey")
        VALUES (${f.companyId}, ${sourceId}, 'customer', ${customerId}, ' 10')`.execute(trx);
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", status, "companyId", "createdBy")
        VALUES (${orderId}, 'SO-SAE-1', ${customerId}, 'USD', 1,
          'Confirmed'::"salesOrderStatus", ${f.companyId}, 'system')`.execute(trx);
      // An order worth nothing does not go to SAE: give it one priced line.
      await sql`
        INSERT INTO "salesOrderLine" ("salesOrderId", "salesOrderLineType", "itemId",
          "saleQuantity", "unitPrice", "companyId", "createdBy")
        VALUES (${orderId}, 'Part', ${f.ids.item}, 1, 100, ${f.companyId}, 'system')`.execute(trx);
    });
    await run(f, orderId);
  } finally {
    await sql`DELETE FROM "saeCommand" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    await sql`DELETE FROM "saeKey" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    await f.cleanup();
  }
}

const userContext = (f: Fixture, level: "Edit" | "Full") =>
  createServiceContext({
    actor: {
      type: "user",
      role: "employee",
      userId: "pgtest-seller",
      permissions: pageClaims({
        sales: {
          view: [f.companyId],
          create: [f.companyId],
          update: [f.companyId],
          delete: level === "Full" ? [f.companyId] : []
        }
      })
    },
    company: { id: f.companyId, groupId: f.groupId },
    caller: client!,
    system: () => client!,
    pg: () => f.db,
    kv: () => {
      throw new Error("No operation here reads the cache");
    }
  });

test("a user with the Edit level cannot release a pedido to SAE", async () => {
  await withApprovedOrder(async (f, orderId) => {
    const result = await sales.releaseSalesOrderToSae(userContext(f, "Edit"), {
      salesOrderId: orderId
    });
    expect(result.error).toMatchObject({ category: "forbidden" });
    const commands = await sql`
      SELECT 1 FROM "saeCommand" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    expect(commands.rows).toEqual([]);
  });
});

test("a user with the Full level releases an approved pedido to SAE", async () => {
  await withApprovedOrder(async (f, orderId) => {
    const result = await sales.releaseSalesOrderToSae(userContext(f, "Full"), {
      salesOrderId: orderId
    });
    expect(result.error).toBeNull();
    const commands = await sql<{ status: string; operation: string }>`
      SELECT status, operation FROM "saeCommand"
      WHERE "companyId" = ${f.companyId} AND "recordType" = 'salesOrder'
        AND "recordId" = ${orderId}`.execute(f.db);
    expect(commands.rows).toEqual([{ status: "Requested", operation: "create" }]);
  });
});
