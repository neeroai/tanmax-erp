// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Runs on the real database: the claim is one SQL function (COT-A5).
import { sql } from "kysely";
import { describe, expect } from "vitest";
import {
  alwaysPostFixture,
  type Fixture,
  seed,
  USER
} from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

async function withQuote(
  run: (f: Fixture, quoteId: string, other: string) => Promise<void>
) {
  const f = await alwaysPostFixture();
  try {
    const quoteId = `${f.prefix}-quote`;
    const other = `${f.prefix}-other`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "user" (id, email, "firstName", "lastName")
        VALUES (${other}, ${`${other}@example.com`}, 'Otra', 'Persona')`.execute(trx);
      await sql`
        INSERT INTO "quote" (id, "quoteId", "customerId", "currencyCode", "exchangeRate",
          "locationId", status, "companyId", "createdBy")
        VALUES (${quoteId}, 'COT-900002', ${f.customerId}, 'USD', 1, ${f.locationId},
          'Draft', ${f.companyId}, ${USER})`.execute(trx);
    });
    await run(f, quoteId, other);
    await sql`DELETE FROM "quoteEditLock" WHERE "quoteId" = ${quoteId}`.execute(f.db);
    await sql`DELETE FROM "user" WHERE id = ${other}`.execute(f.db);
  } finally {
    await f.cleanup();
  }
}

const claim = (f: Fixture, quoteId: string, userId: string) =>
  sql<{ holder: string | null }>`
    SELECT claim_quote_edit(${quoteId}, ${f.companyId}, ${userId}) AS holder`
    .execute(f.db)
    .then((r) => r.rows[0]!.holder);

describe("quote edit lock", () => {
  databaseTest("the first person holds it, a second one is told who", async () => {
    await withQuote(async (f, quoteId, other) => {
      expect(await claim(f, quoteId, USER)).toBe(USER);
      expect(await claim(f, quoteId, other)).toBe(USER);
      expect(await claim(f, quoteId, USER)).toBe(USER);
    });
  });

  databaseTest("after 5 minutes without a sign it can be taken", async () => {
    await withQuote(async (f, quoteId, other) => {
      await claim(f, quoteId, USER);
      const age = (minutes: string) =>
        sql`UPDATE "quoteEditLock" SET "claimedAt" = NOW() - ${minutes}::interval
            WHERE "quoteId" = ${quoteId}`.execute(f.db);
      await age("4 minutes");
      expect(await claim(f, quoteId, other)).toBe(USER);
      await age("6 minutes");
      expect(await claim(f, quoteId, other)).toBe(other);
    });
  });

  databaseTest("a quote of another company is not claimed", async () => {
    await withQuote(async (f, quoteId, other) => {
      const r = await sql<{ holder: string | null }>`
        SELECT claim_quote_edit(${quoteId}, 'nope', ${other}) AS holder`.execute(f.db);
      expect(r.rows[0]!.holder).toBeNull();
    });
  });
});
