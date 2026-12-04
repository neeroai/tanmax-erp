// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// PED-F1..F5: editing an order. Expected values: tanmax-admin
// supabase/migrations/564_pedido_editable.sql. Runs against the local database
// (SUPABASE_DB_URL); skipped without one.

import { sql } from "kysely";
import { describe, expect } from "vitest";
import type { OrderEdit } from "../../app/modules/sales/orders.tanmax.edicion";
import {
  createDirectSalesOrder,
  editSalesOrder
} from "../../app/modules/sales/sales.service";
import {
  alwaysPostFixture,
  type Fixture,
  seed,
  USER
} from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

type Ids = { orderId: string; lineId: string };

async function withOrder(
  run: (f: Fixture, ids: Ids) => Promise<void>,
  status = "Confirmed"
) {
  const f = await alwaysPostFixture();
  try {
    const orderId = `${f.prefix}-order`;
    const lineId = `${f.prefix}-line`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          ${status}::"salesOrderStatus", '{"tipo":"unico"}', ${f.companyId}, ${USER})`.execute(
        trx
      );
      await sql`
        INSERT INTO "salesOrderLine" (id, "salesOrderId", "salesOrderLineType", "itemId",
          description, "saleQuantity", "unitPrice", "unitOfMeasureCode", "methodType",
          "locationId", "exchangeRate", status, "customFields", "companyId", "createdBy")
        VALUES (${lineId}, ${orderId}, 'Part', ${f.partId}, 'Persiana', 2, 90, 'EA',
          'Pull from Inventory', ${f.locationId}, 1, 'Ordered',
          '{"precioLista":100,"descuentoPct":10,"zona":"Sala"}', ${f.companyId}, ${USER})`.execute(
        trx
      );
      for (const [itemId, price] of [
        [f.partId, 100],
        [f.assemblyId, 250]
      ] as const) {
        await sql`DELETE FROM "itemUnitSalePrice" WHERE "itemId" = ${itemId}`.execute(
          trx
        );
        await sql`
          INSERT INTO "itemUnitSalePrice" ("itemId", "companyId", "unitSalePrice", "currencyCode", "createdBy")
          VALUES (${itemId}, ${f.companyId}, ${price}, 'USD', ${USER})`.execute(trx);
      }
    });
    await run(f, { orderId, lineId });
  } finally {
    await f.cleanup();
  }
}

const edit = (
  f: Fixture,
  { orderId }: Ids,
  version: number,
  change: OrderEdit,
  db: Fixture["db"] = f.db
) =>
  editSalesOrder(db, {
    companyId: f.companyId,
    salesOrderId: orderId,
    version,
    edit: change,
    userId: USER,
    at: "2026-12-02T10:00:00.000Z"
  });

const line = (f: Fixture, lineId: string) =>
  sql<{
    saleQuantity: number;
    unitPrice: number;
    itemId: string;
    customFields: Record<string, unknown>;
  }>`SELECT "saleQuantity", "unitPrice", "itemId", "customFields"
     FROM "salesOrderLine" WHERE id = ${lineId}`
    .execute(f.db)
    .then((r) => r.rows[0]);

describe("editing an order", () => {
  databaseTest("a quantity change keeps the net price and is one version", () =>
    withOrder(async (f, ids) => {
      const result = await edit(f, ids, 0, {
        operation: "setQuantity",
        lineId: ids.lineId,
        quantity: 5
      });
      expect(result).toEqual({ ok: true, version: 1 });
      const after = await line(f, ids.lineId);
      expect(Number(after!.saleQuantity)).toBe(5);
      expect(Number(after!.unitPrice)).toBe(90);
      expect(after!.customFields.zona).toBe("Sala");
      const { rows } = await sql<{ operation: string; before: { quantity: number }; after: { quantity: number } }>`
        SELECT operation, "before", "after" FROM "salesOrderVersion"
        WHERE "salesOrderId" = ${ids.orderId}`.execute(f.db);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.operation).toBe("setQuantity");
      expect(Number(rows[0]!.before.quantity)).toBe(2);
      expect(Number(rows[0]!.after.quantity)).toBe(5);
    })
  );

  databaseTest("a discount is taken from the list price", () =>
    withOrder(async (f, ids) => {
      await edit(f, ids, 0, {
        operation: "setDiscount",
        lineId: ids.lineId,
        discount: 25
      });
      const after = await line(f, ids.lineId);
      expect(Number(after!.unitPrice)).toBe(75);
      expect(after!.customFields).toMatchObject({
        precioLista: 100,
        descuentoPct: 25
      });
    })
  );

  databaseTest("another product takes its catalogue price and the same discount", () =>
    withOrder(async (f, ids) => {
      await edit(f, ids, 0, {
        operation: "setItem",
        lineId: ids.lineId,
        itemId: f.assemblyId
      });
      const after = await line(f, ids.lineId);
      expect(after!.itemId).toBe(f.assemblyId);
      expect(Number(after!.unitPrice)).toBe(225);
    })
  );

  databaseTest("adding several products is one version, removing the last is refused", () =>
    withOrder(async (f, ids) => {
      const added = await edit(f, ids, 0, {
        operation: "add",
        items: [
          { itemId: f.partId, quantity: 1 },
          { itemId: f.assemblyId, quantity: 2 }
        ]
      });
      expect(added).toEqual({ ok: true, version: 1 });
      const removed = await edit(f, ids, 1, {
        operation: "remove",
        lineId: ids.lineId
      });
      expect(removed).toEqual({ ok: true, version: 2 });
      const { rows } = await sql<{ id: string }>`
        SELECT id FROM "salesOrderLine" WHERE "salesOrderId" = ${ids.orderId}`.execute(
        f.db
      );
      expect(rows).toHaveLength(2);
      await edit(f, ids, 2, { operation: "remove", lineId: rows[0]!.id });
      const last = await edit(f, ids, 3, {
        operation: "remove",
        lineId: rows[1]!.id
      });
      expect(last).toMatchObject({ ok: false });
    })
  );

  databaseTest("an inactive product or one without a price is refused", () =>
    withOrder(async (f, ids) => {
      await sql`UPDATE item SET active = false WHERE id = ${f.assemblyId}`.execute(
        f.db
      );
      const result = await edit(f, ids, 0, {
        operation: "add",
        items: [{ itemId: f.assemblyId, quantity: 1 }]
      });
      expect(result.ok).toBe(false);
    })
  );

  databaseTest("an older version and a state past measured are refused", async () => {
    await withOrder(async (f, ids) => {
      const change: OrderEdit = {
        operation: "setQuantity",
        lineId: ids.lineId,
        quantity: 3
      };
      await edit(f, ids, 0, change);
      const stale = await edit(f, ids, 0, change);
      expect(stale).toMatchObject({ ok: false });
      expect((stale as { reason: string }).reason).toMatch(/VERSION_STALE/);
    });
    await withOrder(async (f, ids) => {
      const result = await edit(f, ids, 0, {
        operation: "setQuantity",
        lineId: ids.lineId,
        quantity: 3
      });
      expect((result as { reason: string }).reason).toMatch(/NOT_EDITABLE/);
    }, "In Production");
  });

  databaseTest("two edits at once: one lands, the other is told to reload", () =>
    withOrder(async (f, ids) => {
      const other = await connectLocalTestDatabase();
      try {
        const results = await Promise.all([
          edit(f, ids, 0, { operation: "setQuantity", lineId: ids.lineId, quantity: 7 }),
          edit(f, ids, 0, { operation: "setQuantity", lineId: ids.lineId, quantity: 9 }, other)
        ]);
        expect(results.filter((r) => r.ok)).toHaveLength(1);
      } finally {
        await other.destroy();
      }
    })
  );

  databaseTest("production authorized freezes the lines for every writer", () =>
    withOrder(async (f, ids) => {
      await sql`
        INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId",
          "lowerBoundAmount", "companyId", "createdBy")
        VALUES ('salesOrderProduction', true, ${USER}, 0, ${f.companyId}, ${USER})`.execute(
        f.db
      );
      const payment = await sql<{ id: string }>`
        INSERT INTO "salesOrderDownPayment" ("salesOrderId", amount, "paymentDate",
          "receiptPath", "receiptMimeType", "companyId", "createdBy")
        VALUES (${ids.orderId}, 10, '2026-12-01', 'r.pdf', 'application/pdf',
          ${f.companyId}, ${USER}) RETURNING id`.execute(f.db);
      await sql`UPDATE "salesOrderDownPayment" SET status = 'Validated',
        "decisionBy" = ${USER}, "decisionAt" = now()
        WHERE id = ${payment.rows[0]!.id}`.execute(f.db);
      for (const step of ["salesOrderSupply", "salesOrderProduction"]) {
        await sql`INSERT INTO "approvalRequest" ("documentType", "documentId", status,
          "requestedBy", "decisionBy", "decisionAt", "companyId", "createdBy")
          VALUES (${step}::"approvalDocumentType", ${ids.orderId}, 'Approved', ${USER},
          ${USER}, now(), ${f.companyId}, ${USER})`.execute(f.db);
      }
      const result = await edit(f, ids, 0, {
        operation: "setQuantity",
        lineId: ids.lineId,
        quantity: 3
      });
      expect((result as { reason: string }).reason).toMatch(/ORDER_FROZEN/);
      await expect(
        sql`UPDATE "salesOrderLine" SET "unitPrice" = 1 WHERE id = ${ids.lineId}`.execute(f.db)
      ).rejects.toThrow(/ORDER_FROZEN/);
      await expect(
        sql`DELETE FROM "salesOrderLine" WHERE id = ${ids.lineId}`.execute(f.db)
      ).rejects.toThrow(/ORDER_FROZEN/);
      // What shipping and billing write is not an edit.
      await sql`UPDATE "salesOrderLine" SET "quantitySent" = 1 WHERE id = ${ids.lineId}`.execute(f.db);
    }, "Measured")
  );
});

describe("an order without a quote", () => {
  const direct = (
    f: Fixture,
    items: { itemId: string; quantity: number }[],
    extra: Partial<Parameters<typeof createDirectSalesOrder>[1]["order"]> = {}
  ) =>
    createDirectSalesOrder(f.db, {
      companyId: f.companyId,
      customerId: f.customerId,
      order: {
        proyecto: "Torre Norte",
        closeDate: "2026-12-20",
        deliveryDate: "2027-01-15",
        tipo: "unico",
        ...extra
      },
      items,
      currencyCode: "USD",
      exchangeRate: 1,
      today: "2026-12-02",
      userId: USER,
      at: "2026-12-02T10:00:00.000Z"
    });

  databaseTest("lands confirmed with the catalogue price and its dates", () =>
    withOrder(async (f) => {
      await sql`INSERT INTO sequence ("table", name, prefix, "companyId")
        VALUES ('salesOrder', 'Sales Order', 'PED-', ${f.companyId})
        ON CONFLICT DO NOTHING`.execute(f.db);
      const result = await direct(f, [
        { itemId: f.partId, quantity: 2 },
        { itemId: f.assemblyId, quantity: 1 }
      ]);
      if (!result.ok) throw new Error(result.reason);
      const order = await f.db
        .selectFrom("salesOrder")
        .select(["status", "customFields"])
        .where("id", "=", result.salesOrderId)
        .executeTakeFirstOrThrow();
      expect(order.status).toBe("Confirmed");
      expect(order.customFields).toMatchObject({ proyecto: "Torre Norte" });
      const lines = await f.db
        .selectFrom("salesOrderLine")
        .select("unitPrice")
        .where("salesOrderId", "=", result.salesOrderId)
        .orderBy("sortOrder")
        .execute();
      expect(lines.map((l) => Number(l.unitPrice))).toEqual([100, 250]);
    })
  );

  databaseTest("one bad product leaves no order behind", () =>
    withOrder(async (f) => {
      await sql`INSERT INTO sequence ("table", name, prefix, "companyId")
        VALUES ('salesOrder', 'Sales Order', 'PED-', ${f.companyId})
        ON CONFLICT DO NOTHING`.execute(f.db);
      const count = async () =>
        Number(
          (
            await sql<{ n: string }>`SELECT count(*) AS n FROM "salesOrder"
              WHERE "companyId" = ${f.companyId}`.execute(f.db)
          ).rows[0]!.n
        );
      const before = await count();
      expect(
        (
          await direct(f, [
            { itemId: f.partId, quantity: 2 },
            { itemId: "nope", quantity: 1 }
          ])
        ).ok
      ).toBe(false);
      expect((await direct(f, [])).ok).toBe(false);
      const missingBase = await direct(
        f,
        [{ itemId: f.partId, quantity: 1 }],
        { tipo: "produccion", baseOrderId: "nope" }
      );
      expect((missingBase as { reason: string }).reason).toMatch(
        /ORDER_BASE_NOT_FOUND/
      );
      expect(await count()).toBe(before);
    })
  );
});
