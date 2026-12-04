// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-B6: a typed quantity records its author under the same lock as the other
// custom fields of the line, so an observación saved at the same time survives.
// Runs against the local database; skipped without one.

import { sql } from "kysely";
import { describe, expect } from "vitest";
import { editQuoteLineQuantity } from "../../app/modules/sales/sales.service";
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

const setQuantity = (
  f: Fixture,
  quoteId: string,
  lineId: string,
  db: Fixture["db"] = f.db
) =>
  editQuoteLineQuantity(db, {
    companyId: f.companyId,
    quoteId,
    lineId,
    quantity: [7.5],
    userId: USER,
    at: "2026-12-02T10:00:00.000Z"
  });

const lineOf = (f: Fixture, lineId: string) =>
  f.db
    .selectFrom("quoteLine")
    .select(["customFields", "quantity"])
    .where("id", "=", lineId)
    .executeTakeFirstOrThrow();

async function waitUntilBlocked(f: Fixture, waitingPid: number) {
  for (let attempt = 0; attempt < 250; attempt++) {
    const { rows } = await sql<{ blocked: boolean }>`
      SELECT cardinality(pg_blocking_pids(${waitingPid})) > 0 AS blocked`.execute(
      f.db
    );
    if (rows[0]!.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("the quantity edit never waited");
}

describe("editQuoteLineQuantity", () => {
  databaseTest("writes the quantity and the override, keeping origen", () =>
    withLine("Draft", async (f, quoteId, lineId) => {
      expect(await setQuantity(f, quoteId, lineId)).toEqual({ ok: true });
      const line = await lineOf(f, lineId);
      expect(line.quantity?.map(Number)).toEqual([7.5]);
      expect(line.customFields).toMatchObject({
        origen: "manual",
        cantidadOrigen: "override",
        cantidadPor: USER,
        cantidadEn: "2026-12-02T10:00:00.000Z"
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
        let second: ReturnType<typeof setQuantity> | undefined;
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
          second = setQuantity(f, quoteId, lineId, writer);
          await waitUntilBlocked(f, rows[0]!.pid);
        });
        expect(await second).toEqual({ ok: true });
      } finally {
        await holder.destroy();
        await writer.destroy();
      }
      expect((await lineOf(f, lineId)).customFields).toMatchObject({
        observaciones: [saved],
        cantidadOrigen: "override"
      });
    })
  );

  databaseTest("refuses a quote that is no longer in review", () =>
    withLine("Sent", async (f, quoteId, lineId) => {
      expect((await setQuantity(f, quoteId, lineId)).ok).toBe(false);
      const line = await lineOf(f, lineId);
      expect(line.quantity?.map(Number)).toEqual([1]);
      expect(line.customFields).toEqual({ origen: "manual" });
    })
  );
});
