// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Runs on the real database: the rules live in triggers (COT-E3, COT-E8, PED-I4).
import { approveRequest, rejectRequest } from "@tanmax/plataforma/approvals.server";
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
  run: (f: Fixture, quoteId: string) => Promise<void>,
  options: { rule?: boolean; status?: string } = {}
) {
  const { rule = true, status = "Sent" } = options;
  const f = await alwaysPostFixture();
  try {
    const quoteId = `${f.prefix}-quote`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "quote" (id, "quoteId", "customerId", "currencyCode", "exchangeRate",
          "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${quoteId}, 'COT-900001', ${f.customerId}, 'USD', 1, ${f.locationId},
          ${status}::"quoteStatus", '{"proyecto":"Torre"}'::jsonb, ${f.companyId}, ${USER})`.execute(
        trx
      );
      if (rule) {
        await sql`
          INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId",
            "lowerBoundAmount", "companyId", "createdBy")
          VALUES ('quoteDiscard', true, ${USER}, 0, ${f.companyId}, ${USER})`.execute(trx);
      }
    });
    await run(f, quoteId);
  } finally {
    await f.cleanup();
  }
}

const ask = (f: Fixture, quoteId: string, reason = "duplicada") =>
  sql`UPDATE "quote" SET status = 'Discard Requested', "updatedBy" = ${USER},
      "customFields" = "customFields" || ${JSON.stringify({ descarte: { motivo: reason, por: USER, en: "2026-12-02" } })}::jsonb
      WHERE id = ${quoteId}`.execute(f.db);

const move = (f: Fixture, quoteId: string, status: string) =>
  sql`UPDATE "quote" SET status = ${status}::"quoteStatus", "updatedBy" = ${USER}
      WHERE id = ${quoteId}`.execute(f.db);

const quoteOf = (f: Fixture, quoteId: string) =>
  sql<{ status: string; customFields: Record<string, unknown> }>`
    SELECT status, "customFields" FROM "quote" WHERE id = ${quoteId}`
    .execute(f.db)
    .then((r) => r.rows[0]!);

const requests = (f: Fixture, quoteId: string) =>
  sql<{ id: string; status: string; requestNotes: string | null }>`
    SELECT id, status, "requestNotes" FROM "approvalRequest"
    WHERE "documentId" = ${quoteId} AND "documentType" = 'quoteDiscard'
      AND "companyId" = ${f.companyId} ORDER BY "createdAt"`
    .execute(f.db)
    .then((r) => r.rows);

const followUp = (
  f: Fixture,
  quoteId: string,
  row: { received?: boolean; doubts?: string; date?: string }
) =>
  sql`INSERT INTO "quoteFollowUp" ("companyId", "quoteId", folio, received, doubts,
      "expectedCloseDate", "createdBy")
    VALUES (${f.companyId}, ${quoteId}, 'invented', ${row.received ?? null},
      ${row.doubts ?? null}, ${row.date ?? null}::date, ${USER})`.execute(f.db);

describe("discarding a quote", () => {
  databaseTest("asking opens one request with its reason", () =>
    withQuote(async (f, quoteId) => {
      await ask(f, quoteId);
      expect(await requests(f, quoteId)).toMatchObject([
        { status: "Pending", requestNotes: "duplicada" }
      ]);
      expect((await quoteOf(f, quoteId)).customFields).toMatchObject({
        proyecto: "Torre",
        descarte: { motivo: "duplicada", anterior: "Sent" }
      });
    })
  );

  databaseTest("nobody discards it without the approval", () =>
    withQuote(async (f, quoteId) => {
      await expect(move(f, quoteId, "Cancelled")).rejects.toThrow(
        /QUOTE_DISCARD_NOT_APPROVED/
      );
      await ask(f, quoteId);
      await expect(move(f, quoteId, "Cancelled")).rejects.toThrow(
        /QUOTE_DISCARD_NOT_APPROVED/
      );
      expect((await quoteOf(f, quoteId)).status).toBe("Discard Requested");
    })
  );

  databaseTest("approved, it is discarded", () =>
    withQuote(async (f, quoteId) => {
      await ask(f, quoteId);
      const [request] = await requests(f, quoteId);
      const result = await approveRequest(f.db as never, request!.id, USER);
      expect(result.error).toBeNull();
      expect((await quoteOf(f, quoteId)).status).toBe("Cancelled");
      expect((await requests(f, quoteId))[0]!.status).toBe("Approved");
    })
  );

  for (const status of ["Draft", "Sent", "Viewed", "Accepted"]) {
    databaseTest(`rejected, it goes back to ${status}`, () =>
      withQuote(
        async (f, quoteId) => {
          await ask(f, quoteId);
          const [request] = await requests(f, quoteId);
          const result = await rejectRequest(
            f.db as never,
            request!.id,
            USER,
            "sigue viva"
          );
          expect(result.error).toBeNull();
          expect((await quoteOf(f, quoteId)).status).toBe(status);
          expect((await requests(f, quoteId))[0]!.status).toBe("Rejected");
        },
        { status }
      )
    );
  }

  databaseTest("a sent quote never goes back to Draft through a discard", () =>
    withQuote(async (f, quoteId) => {
      await ask(f, quoteId);
      await expect(move(f, quoteId, "Draft")).rejects.toThrow(
        /QUOTE_DISCARD_PENDING/
      );
    })
  );

  databaseTest("taking the request back closes it, and it can be asked again", () =>
    withQuote(async (f, quoteId) => {
      await ask(f, quoteId);
      await move(f, quoteId, "Sent");
      expect((await requests(f, quoteId))[0]!.status).toBe("Cancelled");
      await ask(f, quoteId, "otra vez");
      expect(
        (await requests(f, quoteId)).filter((r) => r.status === "Pending")
      ).toHaveLength(1);
    })
  );

  databaseTest("a company without the rule is not bound", () =>
    withQuote(
      async (f, quoteId) => {
        await move(f, quoteId, "Cancelled");
        expect((await quoteOf(f, quoteId)).status).toBe("Cancelled");
        expect(await requests(f, quoteId)).toEqual([]);
      },
      { rule: false }
    )
  );
});

describe("follow-up", () => {
  databaseTest("takes the quote's folio, never the caller's", () =>
    withQuote(async (f, quoteId) => {
      await followUp(f, quoteId, { received: true });
      const rows = await sql<{ folio: string }>`
        SELECT folio FROM "quoteFollowUp" WHERE "quoteId" = ${quoteId}`.execute(f.db);
      expect(rows.rows).toEqual([{ folio: "COT-900001" }]);
    })
  );

  databaseTest("says something", () =>
    withQuote(async (f, quoteId) => {
      await expect(followUp(f, quoteId, {})).rejects.toThrow(/says_something/);
      await expect(followUp(f, quoteId, { doubts: "  " })).rejects.toThrow(
        /doubts_check/
      );
    })
  );

  databaseTest("is for a quote the customer has", () =>
    withQuote(
      async (f, quoteId) => {
        await expect(followUp(f, quoteId, { received: true })).rejects.toThrow(
          /FOLLOW_UP_NOT_SENT/
        );
      },
      { status: "Draft" }
    )
  );

  databaseTest("is added, never changed", () =>
    withQuote(async (f, quoteId) => {
      await followUp(f, quoteId, { date: "2026-12-20" });
      await expect(
        sql`UPDATE "quoteFollowUp" SET doubts = 'x' WHERE "quoteId" = ${quoteId}`.execute(
          f.db
        )
      ).rejects.toThrow(/FOLLOW_UP_IMMUTABLE/);
    })
  );
});
