// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The order charges what the quote promised: both discounts in the line price
// (COT-B18). Runs against the local database (SUPABASE_DB_URL); skipped
// without one.

import { expect } from "vitest";
import {
  convertDocument,
  invokePosting
} from "../../app/modules/shared/shared.service";
import { alwaysPostFixture, seed, unwrap, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("the order line nets both discounts and is no longer optional", async () => {
  const f = await alwaysPostFixture();
  try {
    const quoteId = `${f.prefix}-quote`;
    const quoteLineId = `${f.prefix}-line`;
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
          quoteId: "COT-1",
          customerId: f.customerId,
          status: "Sent",
          currencyCode: "USD",
          exchangeRate: 1,
          customFields: JSON.stringify({ descuentoGlobalPct: 10 }),
          companyId: f.companyId,
          createdBy: USER
        })
        .execute();
      for (const table of ["quotePayment", "quoteShipment"] as const) {
        await trx
          .insertInto(table)
          .values({ id: quoteId, companyId: f.companyId })
          .execute();
      }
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
          quantity: [4],
          customFields: { zona: "Sala", opcional: true },
          companyId: f.companyId,
          createdBy: USER
        })
        .execute();
      await trx
        .insertInto("quoteLinePrice")
        .values({
          quoteId,
          quoteLineId,
          quantity: 4,
          unitPrice: 100,
          discountPercent: 0.1,
          leadTime: 0,
          companyId: f.companyId,
          createdBy: USER
        })
        .execute();
    });
    const { convertedId } = unwrap(
      await invokePosting(
        f.service,
        "convert",
        {
          type: "quoteToSalesOrder",
          id: quoteId,
          order: {
            proyecto: "Torre Norte",
            closeDate: "2026-12-20",
            deliveryDate: "2027-01-15",
            tipo: "unico"
          },
          selectedLines: { [quoteLineId]: { quantity: 4 } }
        },
        convertDocument
      )
    );
    const line = await f.db
      .selectFrom("salesOrderLine")
      .select(["unitPrice", "customFields"])
      .where("salesOrderId", "=", convertedId!)
      .executeTakeFirstOrThrow();
    // 100 less 10 % is 90; 90 less 10 % is 81: 19 % off the list price.
    expect(Number(line.unitPrice)).toBeCloseTo(81, 10);
    expect(line.customFields).toEqual({
      zona: "Sala",
      precioLista: 100,
      descuentoPct: 19
    });
  } finally {
    await f.cleanup();
  }
});
