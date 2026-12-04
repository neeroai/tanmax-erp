// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// PED-D5: authorizing production also moves the order, unless the database
// holds it. Expected values: tanmax-admin
// lib/contextos/pedidos/produccion-un-acto.ts. Local database only.

import { approveRequest } from "@tanmax/plataforma/approvals.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { moveAuthorizedOrderToProduction } from "../../app/modules/sales/sales.service";
import { alwaysPostFixture, type Fixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

async function withOrder(
  status: string,
  run: (f: Fixture, orderId: string) => Promise<void>
) {
  const f = await alwaysPostFixture();
  try {
    const orderId = `${f.prefix}-order`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          ${status}::"salesOrderStatus", '{"tipo":"unico"}'::jsonb, ${f.companyId}, ${USER})`.execute(
        trx
      );
      for (const step of ["Supply", "Production"]) {
        await sql`
          INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId",
            "lowerBoundAmount", "companyId", "createdBy")
          VALUES (${`salesOrder${step}`}::"approvalDocumentType", true, ${USER}, 0,
            ${f.companyId}, ${USER})`.execute(trx);
      }
    });
    await run(f, orderId);
  } finally {
    await f.cleanup();
  }
}

async function approve(f: Fixture, orderId: string, step: string) {
  const { rows } = await sql<{ id: string }>`
    INSERT INTO "approvalRequest" ("documentType", "documentId", status,
      "requestedBy", "companyId", "createdBy")
    VALUES (${`salesOrder${step}`}::"approvalDocumentType", ${orderId}, 'Pending',
      ${USER}, ${f.companyId}, ${USER}) RETURNING id`.execute(f.db);
  const result = await f.db
    .transaction()
    .execute((trx) => approveRequest(trx, rows[0]!.id, USER));
  if (result.error) throw new Error(result.error.message);
}

async function payment(f: Fixture, orderId: string) {
  const { rows } = await sql<{ id: string }>`
    INSERT INTO "salesOrderDownPayment" ("salesOrderId", amount, "paymentDate",
      "receiptPath", "receiptMimeType", "companyId", "createdBy")
    VALUES (${orderId}, 100, '2026-12-01', 'x/receipt.pdf', 'application/pdf',
      ${f.companyId}, ${USER}) RETURNING id`.execute(f.db);
  await sql`UPDATE "salesOrderDownPayment" SET status = 'Validated',
    "decisionBy" = ${USER}, "decisionAt" = now() WHERE id = ${rows[0]!.id}`.execute(
    f.db
  );
}

const act = (f: Fixture, orderId: string) =>
  moveAuthorizedOrderToProduction(f.db, {
    companyId: f.companyId,
    salesOrderId: orderId,
    userId: USER
  });

const statusOf = async (f: Fixture, orderId: string) =>
  (
    await f.db
      .selectFrom("salesOrder")
      .select("status")
      .where("id", "=", orderId)
      .executeTakeFirstOrThrow()
  ).status;

databaseTest("an authorized measured order moves and its log names the approver", () =>
  withOrder("Measured", async (f, orderId) => {
    await payment(f, orderId);
    await approve(f, orderId, "Supply");
    await approve(f, orderId, "Production");
    expect(await act(f, orderId)).toBe("moved");
    expect(await statusOf(f, orderId)).toBe("In Production");
    const { rows } = await sql<{ createdBy: string }>`
      SELECT "createdBy" FROM "salesOrderStatusHistory"
      WHERE "salesOrderId" = ${orderId} AND status = 'In Production'`.execute(
      f.db
    );
    expect(rows).toEqual([{ createdBy: USER }]);
  })
);

databaseTest("an order the database holds keeps its state", () =>
  withOrder("Measured", async (f, orderId) => {
    expect(await act(f, orderId)).toBe("held");
    expect(await statusOf(f, orderId)).toBe("Measured");
  })
);

databaseTest("an order that is not measured does not move", () =>
  withOrder("Confirmed", async (f, orderId) => {
    expect(await act(f, orderId)).toBe("held");
    expect(await statusOf(f, orderId)).toBe("Confirmed");
  })
);
