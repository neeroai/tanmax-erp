// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-A10 / COT-B10: a line's fields are merged under a lock, so two people
// adding an observación at once both keep theirs, and a quote sent meanwhile is
// not edited. Runs against the local database; skipped without one.

import { sql } from "kysely";
import { describe, expect } from "vitest";
import { editQuoteLineFields } from "../../app/modules/sales/sales.service";
import {
  alwaysPostFixture,
  type Fixture,
  seed,
  USER
} from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

async function withLine(
  status: "Draft" | "Sent",
  run: (f: Fixture, quoteId: string, lineId: string) => Promise<void>
) {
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
          status,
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
          customFields: { origen: "manual" },
          companyId: f.companyId,
          createdBy: USER
        })
        .execute();
    });
    await run(f, quoteId, lineId);
  } finally {
    await f.cleanup();
  }
}

const edit = (
  f: Fixture,
  quoteId: string,
  lineId: string,
  fields: { zona?: string; observacion?: string },
  db: Fixture["db"] = f.db
) =>
  editQuoteLineFields(db, {
    companyId: f.companyId,
    quoteId,
    lineId,
    edit: fields,
    userId: USER,
    at: "2026-12-02T10:00:00.000Z"
  });

const fieldsOf = (f: Fixture, lineId: string) =>
  f.db
    .selectFrom("quoteLine")
    .select("customFields")
    .where("id", "=", lineId)
    .executeTakeFirstOrThrow()
    .then((row) => row.customFields as Record<string, unknown>);

/** Resolves once `waitingPid` waits for a lock another session holds. */
async function waitUntilBlocked(f: Fixture, waitingPid: number) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const { rows } = await sql<{ blocked: boolean }>`
      SELECT cardinality(pg_blocking_pids(${waitingPid})) > 0 AS blocked`.execute(
      f.db
    );
    if (rows[0]!.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the second edit never waited");
}

describe("editQuoteLineFields", () => {
  databaseTest("writes the fields and keeps origen", () =>
    withLine("Draft", async (f, quoteId, lineId) => {
      const result = await edit(f, quoteId, lineId, {
        zona: "Recámaras",
        observacion: "revisar con obra"
      });
      expect(result).toEqual({ ok: true });
      expect(await fieldsOf(f, lineId)).toMatchObject({
        origen: "manual",
        zona: "Recámaras",
        observaciones: [{ texto: "revisar con obra", por: USER }]
      });
    })
  );

  databaseTest("keeps an observación another edit is still saving", () =>
    withLine("Draft", async (f, quoteId, lineId) => {
      const saved = { texto: "uno", por: USER, en: "2026-12-02T09:00:00.000Z" };
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      try {
        const { rows } = await sql<{ pid: number }>`
          SELECT pg_backend_pid() AS pid`.execute(writer);
        let second: ReturnType<typeof edit> | undefined;
        // The first edit is open: its row is written and not committed yet.
        await holder.transaction().execute(async (trx) => {
          await trx
            .updateTable("quoteLine")
            .set({
              customFields: JSON.stringify({
                origen: "manual",
                observaciones: [saved]
              })
            })
            .where("id", "=", lineId)
            .execute();
          second = edit(f, quoteId, lineId, { observacion: "dos" }, writer);
          await waitUntilBlocked(f, rows[0]!.pid);
        });
        expect(await second).toEqual({ ok: true });
      } finally {
        await holder.destroy();
        await writer.destroy();
      }
      const { observaciones } = (await fieldsOf(f, lineId)) as {
        observaciones: { texto: string }[];
      };
      expect(observaciones.map((o) => o.texto)).toEqual(["uno", "dos"]);
    })
  );

  databaseTest("refuses a quote that is no longer in review", () =>
    withLine("Sent", async (f, quoteId, lineId) => {
      const result = await edit(f, quoteId, lineId, { zona: "Sala" });
      expect(result.ok).toBe(false);
      expect(await fieldsOf(f, lineId)).toEqual({ origen: "manual" });
    })
  );
});
