// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Every Tanmax read behind a quote or an order screen, through the real API:
// their column lists are plain text, so a column that does not exist compiles
// and then sends the person back to the list. Local database only.

import { sql } from "kysely";
import { expect } from "vitest";
import * as sales from "../../app/modules/sales/sales.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { localServiceRoleClient, postgrestTest } from "./fixtures/local-supabase";

postgrestTest("the reads of a quote and an order answer without an error", async () => {
  const client = localServiceRoleClient()!;
  const f = await alwaysPostFixture();
  try {
    const quoteId = `${f.prefix}-quote`;
    const orderId = `${f.prefix}-order`;
    await seed(f, async (trx) => {
      await sql`INSERT INTO quote (id, "quoteId", "customerId", status, "currencyCode",
          "exchangeRate", "customFields", "companyId", "createdBy")
        VALUES (${quoteId}, 'COT-009001', ${f.customerId}, 'Draft', 'USD', 1,
          '{"proyecto":"Torre"}'::jsonb, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          'Confirmed', '{"tipo":"unico"}'::jsonb, ${f.companyId}, ${USER})`.execute(trx);
    });
    const company = f.companyId;

    for (const read of [
      sales.getQuoteRevisionIds(client, company, "COT-009001"),
      sales.getQuoteBlockers(client, company, quoteId),
      sales.getQuoteFollowUps(client, company, ["COT-009001"]),
      sales.getQuoteDiscardRequests(client, company, quoteId),
      sales.getQuoteInboxCase(client, company, quoteId),
      sales.getQuoteRevisionHistory(client, company, "COT-009001"),
      sales.getQuoteCopies(client, company, quoteId),
      sales.getSalesOrderDownPayments(client, company, orderId),
      sales.getSalesOrderRequirements(client, company, orderId),
      sales.getSalesOrderApprovals(client, company, orderId),
      sales.getSalesOrderTransitions(client, company, orderId),
      sales.getSalesOrderVersions(client, company, orderId),
      sales.getMissingRequirements(client, company)
    ]) {
      expect((await read).error).toBeNull();
    }
    const missing = await sales.getMissingRequirements(client, company);
    expect(missing.data?.map((order) => order.missing.length)).toEqual([4]);

    // These throw on a failed read.
    await sales.getQuoteTabSummary(client, company);
    await sales.getQuoteListAggregates(client, company, [quoteId]);
    await sales.getOrderTabSummary(client, company);
    await sales.getOrderListAggregates(client, company, [
      { id: orderId, opportunityId: null }
    ]);
  } finally {
    await f.cleanup();
  }
});
