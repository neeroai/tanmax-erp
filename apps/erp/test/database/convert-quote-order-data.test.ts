// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// PED-A2, A4, A5, F7: what an order keeps from its quote and from the executive,
// and the ceiling of a base order. Runs against the local database
// (SUPABASE_DB_URL); skipped without one.

import { expect } from "vitest";
import type { OrderCreation } from "../../app/modules/sales/orders.tanmax.reglas";
import {
  convertDocument,
  invokePosting
} from "../../app/modules/shared/shared.service";
import {
  alwaysPostFixture,
  type Fixture,
  seed,
  unwrap,
  USER
} from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

async function convert(
  f: Fixture,
  key: string,
  order: OrderCreation | undefined,
  options: { status?: "Sent" | "Viewed" | "Accepted" | "Draft"; quantity?: number } = {}
) {
  const { status = "Sent", quantity = 4 } = options;
  const quoteId = `${f.prefix}-quote-${key}`;
  const quoteLineId = `${f.prefix}-line-${key}`;
  await seed(f, async (trx) => {
    await trx
      .insertInto("sequence")
      .values({
        table: "salesOrder",
        name: "Sales Order",
        prefix: "PED-",
        companyId: f.companyId
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    await trx
      .insertInto("quote")
      .values({
        id: quoteId,
        quoteId: `COT-${key}`,
        revisionId: 2,
        customerId: f.customerId,
        status,
        currencyCode: "USD",
        exchangeRate: 1,
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("quotePayment")
      .values({ id: quoteId, companyId: f.companyId })
      .execute();
    await trx
      .insertInto("quoteShipment")
      .values({ id: quoteId, companyId: f.companyId })
      .execute();
    await trx
      .insertInto("quoteLine")
      .values({
        id: quoteLineId,
        quoteId,
        itemId: f.partId,
        itemType: "Part",
        description: "Persiana",
        methodType: "Pull from Inventory",
        unitOfMeasureCode: "EA",
        quantity: [quantity],
        customFields: { zona: "Sala" },
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("quoteLinePrice")
      .values({
        quoteId,
        quoteLineId,
        quantity,
        unitPrice: 100,
        discountPercent: 0.1,
        leadTime: 0,
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
  });
  return invokePosting(
    f.service,
    "convert",
    {
      type: "quoteToSalesOrder",
      id: quoteId,
      order,
      selectedLines: { [quoteLineId]: { quantity } }
    },
    convertDocument
  );
}

const order = (extra: Partial<OrderCreation> = {}): OrderCreation => ({
  proyecto: "Torre Norte",
  closeDate: "2026-12-20",
  deliveryDate: "2027-01-15",
  tipo: "unico",
  ...extra
});

databaseTest("the order keeps its quote, project, dates and line prices", async () => {
  const f = await alwaysPostFixture();
  try {
    const { convertedId } = unwrap(await convert(f, "1", order()));
    const created = await f.db
      .selectFrom("salesOrder")
      .select(["customFields", "status"])
      .where("id", "=", convertedId!)
      .executeTakeFirstOrThrow();
    expect(created.status).toBe("Confirmed");
    expect(created.customFields).toMatchObject({
      proyecto: "Torre Norte",
      fechaCierre: "2026-12-20",
      tipo: "unico",
      cotizacion: { folio: "COT-1", revision: 2 }
    });
    const shipment = await f.db
      .selectFrom("salesOrderShipment")
      .select("receiptPromisedDate")
      .where("id", "=", convertedId!)
      .executeTakeFirstOrThrow();
    expect(shipment.receiptPromisedDate).toBe("2027-01-15");
    const line = await f.db
      .selectFrom("salesOrderLine")
      .select(["unitPrice", "customFields"])
      .where("salesOrderId", "=", convertedId!)
      .executeTakeFirstOrThrow();
    expect(Number(line.unitPrice)).toBe(90);
    expect(line.customFields).toMatchObject({
      zona: "Sala",
      precioLista: 100,
      descuentoPct: 10
    });
  } finally {
    await f.cleanup();
  }
});

databaseTest("a viewed or accepted quote converts, a draft does not", async () => {
  const f = await alwaysPostFixture();
  try {
    for (const status of ["Viewed", "Accepted"] as const) {
      expect((await convert(f, status, order(), { status })).error).toBeNull();
    }
    const draft = await convert(f, "Draft", order(), { status: "Draft" });
    expect(draft.error).not.toBeNull();
  } finally {
    await f.cleanup();
  }
});

databaseTest("production orders never exceed their base order", async () => {
  const f = await alwaysPostFixture();
  try {
    const base = unwrap(
      await convert(f, "base", order({ tipo: "base" }), { quantity: 10 })
    ).convertedId!;
    const production = order({ tipo: "produccion", baseOrderId: base });
    expect(
      (await convert(f, "p1", production, { quantity: 6 })).error
    ).toBeNull();
    const over = await convert(f, "p2", production, { quantity: 5 });
    expect(over.error?.message).toMatch(/ORDER_EXCEEDS_BASE/);
    expect(
      (await convert(f, "p3", production, { quantity: 4 })).error
    ).toBeNull();
    const unknown = await convert(
      f,
      "p4",
      order({ tipo: "produccion", baseOrderId: "nope" })
    );
    expect(unknown.error?.message).toMatch(/ORDER_BASE_NOT_FOUND/);
  } finally {
    await f.cleanup();
  }
});
