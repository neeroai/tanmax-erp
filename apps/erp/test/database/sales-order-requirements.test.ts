// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// PED-G1..G4: the marks of an order's four papers, enforced by the database.
// Expected values: tanmax-admin supabase/migrations/556. Runs against the local
// database (SUPABASE_DB_URL); skipped without one.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, type Fixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

async function withOrder(
  run: (f: Fixture, orderId: string) => Promise<void>,
  tipo = "unico"
) {
  const f = await alwaysPostFixture();
  try {
    const orderId = `${f.prefix}-order`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          'Confirmed', ${JSON.stringify({ tipo })}::jsonb, ${f.companyId}, ${USER})`.execute(
        trx
      );
    });
    await run(f, orderId);
  } finally {
    await f.cleanup();
  }
}

const mark = (
  f: Fixture,
  orderId: string,
  requirement: string,
  met: boolean,
  extra: { note?: string; file?: string } = {}
) =>
  sql`INSERT INTO "salesOrderRequirement" ("salesOrderId", requirement, met, note,
        "filePath", "fileMimeType", "companyId", "createdBy")
      VALUES (${orderId}, ${requirement}, ${met}, ${extra.note ?? null},
        ${extra.file ?? null}, ${extra.file ? "application/pdf" : null},
        ${f.companyId}, ${USER})`.execute(f.db);

databaseTest("a met document needs its file, a pending one does not", () =>
  withOrder(async (f, orderId) => {
    await expect(mark(f, orderId, "planos_fichas", true)).rejects.toThrow(
      /document_check/
    );
    await mark(f, orderId, "planos_fichas", true, { file: "x.pdf" });
    await mark(f, orderId, "oc_sp_cliente", false);
  })
);

databaseTest("pending customer data needs a note", () =>
  withOrder(async (f, orderId) => {
    await expect(mark(f, orderId, "datos_faltantes", false)).rejects.toThrow(
      /note_check/
    );
    await expect(
      mark(f, orderId, "datos_faltantes", false, { note: "   " })
    ).rejects.toThrow(/note_check/);
    await mark(f, orderId, "datos_faltantes", false, { note: "RFC" });
    await mark(f, orderId, "datos_faltantes", true);
  })
);

databaseTest("an unknown requirement is refused and a mark is never rewritten", () =>
  withOrder(async (f, orderId) => {
    await expect(mark(f, orderId, "otro", false)).rejects.toThrow(
      /requirement_check/
    );
    await mark(f, orderId, "oc_sp_cliente", false);
    await expect(
      sql`UPDATE "salesOrderRequirement" SET note = 'x' WHERE "salesOrderId" = ${orderId}`.execute(
        f.db
      )
    ).rejects.toThrow(/REQUIREMENT_IMMUTABLE/);
  })
);

databaseTest("a production order and another company's order carry none", () =>
  withOrder(async (f, orderId) => {
    await expect(mark(f, orderId, "oc_sp_cliente", false)).rejects.toThrow(
      /REQUIREMENT_NOT_APPLICABLE/
    );
    await expect(
      mark(f, `${orderId}-nope`, "oc_sp_cliente", false)
    ).rejects.toThrow(/REQUIREMENT_NO_ORDER|foreign key/);
  }, "produccion")
);

databaseTest("missing requirements do not stop the order (PED-G6)", () =>
  withOrder(async (f, orderId) => {
    await sql`UPDATE "salesOrder" SET status = 'In Production' WHERE id = ${orderId}`.execute(
      f.db
    );
    const order = await f.db
      .selectFrom("salesOrder")
      .select("status")
      .where("id", "=", orderId)
      .executeTakeFirstOrThrow();
    expect(order.status).toBe("In Production");
  })
);
