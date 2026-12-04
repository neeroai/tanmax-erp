// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// A revision or a duplicate keeps the quote's own data (project, city, scope,
// global discount) and drops the discard record of the old one. Runs against
// the local database (SUPABASE_DB_URL); skipped without one.

import { expect } from "vitest";
import {
  type GetMethodResult,
  getMethod
} from "../../app/modules/production/production.service";
import { saveQuoteLineWithPrices } from "../../app/modules/sales/sales.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

for (const asRevision of [true, false]) {
  databaseTest(
    `a ${asRevision ? "revision" : "duplicate"} keeps the project and the global discount, not the discard`,
    async () => {
      const f = await alwaysPostFixture();
      try {
        const quoteId = `${f.prefix}-quote`;
        await seed(f, async (trx) => {
          await trx
            .insertInto("quote")
            .values({
              id: quoteId,
              quoteId: "COT-001001",
              customerId: f.customerId,
              status: "Sent",
              currencyCode: "USD",
              exchangeRate: 1,
              customFields: JSON.stringify({
                proyecto: "Torre Norte",
                ciudad: "Monterrey",
                descuentoGlobalPct: 10,
                descarte: { motivo: "x", por: USER, en: "2026-12-01" }
              }),
              companyId: f.companyId,
              createdBy: USER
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
          for (const table of ["quotePayment", "quoteShipment"] as const) {
            await trx
              .insertInto(table)
              .values({ id: quoteId, companyId: f.companyId })
              .execute();
          }
        });

        const copied = (await getMethod(f.service, {
          sourceId: quoteId,
          targetId: asRevision ? quoteId : "",
          type: "quoteToQuote"
        })) as GetMethodResult;

        const copy = await f.db
          .selectFrom("quote")
          .select(["customFields"])
          .where("id", "=", copied.newQuoteId!)
          .executeTakeFirstOrThrow();
        expect(copy.customFields).toEqual({
          proyecto: "Torre Norte",
          ciudad: "Monterrey",
          descuentoGlobalPct: 10
        });
      } finally {
        await f.cleanup();
      }
    }
  );
}

databaseTest(
  "saving a partida's form keeps the fields the form does not show",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const quoteId = `${f.prefix}-quote`;
      const lineId = `${f.prefix}-line`;
      await seed(f, async (trx) => {
        await trx
          .insertInto("quote")
          .values({
            id: quoteId,
            quoteId: "COT-001001",
            customerId: f.customerId,
            status: "Draft",
            currencyCode: "USD",
            exchangeRate: 1,
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
        await trx
          .insertInto("quoteLine")
          .values({
            id: lineId,
            quoteId,
            itemId: f.partId,
            description: "Persiana",
            methodType: "Pull from Inventory",
            status: "Not Started",
            unitOfMeasureCode: "EA",
            quantity: [1],
            customFields: { zona: "Sala", opcional: true },
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
      });
      const save = (customFields: Record<string, string>) =>
        saveQuoteLineWithPrices(f.db, {
          companyId: f.companyId,
          quoteId,
          lineId,
          line: { description: "Cortina", customFields },
          removedQuantities: [],
          priceRows: []
        });

      await save({});
      await save({ color: "White" });

      const line = await f.db
        .selectFrom("quoteLine")
        .select(["description", "customFields"])
        .where("id", "=", lineId)
        .executeTakeFirstOrThrow();
      expect(line).toEqual({
        description: "Cortina",
        customFields: { zona: "Sala", opcional: true, color: "White" }
      });
    } finally {
      await f.cleanup();
    }
  }
);
