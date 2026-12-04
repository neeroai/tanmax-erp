// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// «Emitir revisión»: a revision of a Sent quote keeps the folio, takes the next
// revisionId, starts as a Draft with no expirationDate, and the old revision
// is no longer current. Runs against the local database (SUPABASE_DB_URL);
// skipped without one.

import { expect } from "vitest";
import {
  type GetMethodResult,
  getMethod
} from "../../app/modules/production/production.service";
import { revisionRefusal } from "../../app/modules/sales/quotes.tanmax.revisiones";
import {
  alwaysPostFixture,
  seed,
  USER
} from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest(
  "a revision of a Sent quote is a Draft of the same folio and replaces it",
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
            expirationDate: f.today,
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
      });

      const copied = (await getMethod(f.service, {
        sourceId: quoteId,
        targetId: quoteId,
        type: "quoteToQuote"
      })) as GetMethodResult;

      const revision = await f.db
        .selectFrom("quote")
        .select(["quoteId", "revisionId", "status", "expirationDate"])
        .where("id", "=", copied.newQuoteId!)
        .executeTakeFirstOrThrow();
      expect(revision.quoteId).toBe("COT-001001");
      expect(revision.revisionId).toBe(1);
      expect(revision.status).toBe("Draft");
      expect(revision.expirationDate).toBeNull();

      const rows = await f.db
        .selectFrom("quote")
        .select(["revisionId", "status"])
        .where("quoteId", "=", "COT-001001")
        .where("companyId", "=", f.companyId)
        .execute();
      const revisionIds = rows.map((row) => row.revisionId);
      // The old revision stays, as Sent, and the server refuses to convert it.
      expect(revisionIds.sort()).toEqual([0, 1]);
      expect(
        revisionRefusal("convert", { status: "Sent", revisionId: 0, revisionIds })
      ).not.toBeNull();
      expect(
        revisionRefusal("convert", { status: "Sent", revisionId: 1, revisionIds })
      ).toBeNull();
    } finally {
      await f.cleanup();
    }
  }
);
