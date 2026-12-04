// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// «Copiar a otro cliente» (COT-B16): a new quote for another customer with the
// same partidas and prices, linked to the one it came from. Runs against the
// local database (SUPABASE_DB_URL); skipped without one.

import { expect } from "vitest";
import {
  type GetMethodResult,
  getMethod
} from "../../app/modules/production/production.service";
import { alwaysPostFixture, type Fixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

async function source(f: Fixture) {
  const quoteId = `${f.prefix}-quote`;
  const otherCustomer = `${f.prefix}-other`;
  await seed(f, async (trx) => {
    await trx
      .insertInto("customer")
      .values({
        id: otherCustomer,
        readableId: "CUST-OTHER",
        name: `${f.prefix} Constructora`,
        companyId: f.companyId
      })
      .execute();
    await trx
      .insertInto("sequence")
      .values({
        table: "quote",
        name: "Quote",
        prefix: "COT-",
        next: 1001,
        size: 6,
        step: 1,
        companyId: f.companyId
      })
      .onConflict((oc) => oc.doNothing())
      .execute();
    await trx
      .insertInto("quote")
      .values({
        id: quoteId,
        quoteId: "COT-009000",
        customerId: f.customerId,
        customerReference: "OC-77",
        status: "Sent",
        currencyCode: "USD",
        exchangeRate: 1,
        customFields: JSON.stringify({
          proyecto: "Torre Norte",
          solicitante: "Ana",
          descuentoGlobalPct: 10
        }),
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
        id: `${f.prefix}-line`,
        quoteId,
        itemId: f.partId,
        description: "Persiana",
        methodType: "Pull from Inventory",
        status: "Not Started",
        unitOfMeasureCode: "EA",
        quantity: [4],
        customerPartId: "SU-CLAVE",
        customFields: { zona: "Sala" },
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("quoteLinePrice")
      .values({
        quoteId,
        quoteLineId: `${f.prefix}-line`,
        quantity: 4,
        unitPrice: 100,
        discountPercent: 0.1,
        leadTime: 0,
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
  });
  return { quoteId, otherCustomer };
}

databaseTest(
  "the copy is the other customer's draft, with the same partidas and prices",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const { quoteId, otherCustomer } = await source(f);
      const { newQuoteId } = (await getMethod(f.service, {
        type: "quoteToQuote",
        sourceId: quoteId,
        targetId: "",
        customer: { customerId: otherCustomer }
      })) as GetMethodResult;

      const copy = await f.db
        .selectFrom("quote")
        .innerJoin("opportunity", "opportunity.id", "quote.opportunityId")
        .select([
          "quote.customerId",
          "quote.customerReference",
          "quote.status",
          "quote.quoteId",
          "quote.expirationDate",
          "quote.customFields",
          "opportunity.customerId as opportunityCustomer"
        ])
        .where("quote.id", "=", newQuoteId!)
        .executeTakeFirstOrThrow();
      expect(copy.quoteId).not.toBe("COT-009000");
      expect(copy).toMatchObject({
        customerId: otherCustomer,
        opportunityCustomer: otherCustomer,
        customerReference: null,
        status: "Draft",
        expirationDate: null
      });
      expect(copy.customFields).toEqual({
        proyecto: "Torre Norte",
        descuentoGlobalPct: 10,
        copiadaDe: { id: quoteId, folio: "COT-009000" }
      });

      const line = await f.db
        .selectFrom("quoteLine")
        .innerJoin("quoteLinePrice", "quoteLinePrice.quoteLineId", "quoteLine.id")
        .select([
          "quoteLine.customFields",
          "quoteLine.customerPartId",
          "quoteLinePrice.unitPrice",
          "quoteLinePrice.discountPercent"
        ])
        .where("quoteLine.quoteId", "=", newQuoteId!)
        .executeTakeFirstOrThrow();
      expect(Number(line.unitPrice)).toBe(100);
      expect(Number(line.discountPercent)).toBe(0.1);
      expect(line.customFields).toEqual({ zona: "Sala" });
      // The other customer's own part number is not theirs to see.
      expect(line.customerPartId).toBeNull();

      const original = await f.db
        .selectFrom("quote")
        .select(["customerId", "status"])
        .where("id", "=", quoteId)
        .executeTakeFirstOrThrow();
      expect(original).toEqual({ customerId: f.customerId, status: "Sent" });
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest("a customer of another company is refused", async () => {
  const f = await alwaysPostFixture();
  try {
    const { quoteId } = await source(f);
    await expect(
      getMethod(f.service, {
        type: "quoteToQuote",
        sourceId: quoteId,
        targetId: "",
        customer: { customerId: "not-a-customer-here" }
      })
    ).rejects.toThrow();
    const copies = await f.db
      .selectFrom("quote")
      .select("id")
      .where("companyId", "=", f.companyId)
      .where("id", "!=", quoteId)
      .execute();
    expect(copies).toEqual([]);
  } finally {
    await f.cleanup();
  }
});

databaseTest("a revision keeps its customer", async () => {
  const f = await alwaysPostFixture();
  try {
    const { quoteId, otherCustomer } = await source(f);
    await expect(
      getMethod(f.service, {
        type: "quoteToQuote",
        sourceId: quoteId,
        targetId: quoteId,
        customer: { customerId: otherCustomer }
      })
    ).rejects.toThrow();
  } finally {
    await f.cleanup();
  }
});
