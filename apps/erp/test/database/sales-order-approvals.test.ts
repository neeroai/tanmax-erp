// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Money rules of a sales order, enforced by the database for every writer
// (screen, API, agent, job). They apply to a company that has an enabled
// approval rule for the step; a company without one is unaffected.
// Expected values: tanmax-admin supabase/migrations 541, 560, 561, 562, 563.
// Runs against the local database (SUPABASE_DB_URL); skipped without one.

import { sql } from "kysely";
import { describe, expect } from "vitest";
import {
  alwaysPostFixture,
  type Fixture,
  seed,
  USER
} from "./fixtures/always-post";
import { approveRequest, rejectRequest } from "@tanmax/plataforma/approvals.server";
import { databaseTest } from "./fixtures/local-database";

type Step = "Supply" | "Production" | "Delivery" | "Cancellation";
const STEPS: Step[] = ["Supply", "Production", "Delivery", "Cancellation"];

async function withOrder(
  run: (f: Fixture, orderId: string) => Promise<void>,
  options: { rules?: boolean; status?: string; orderType?: string } = {}
) {
  const { rules = true, status = "Measured", orderType = "unico" } = options;
  const f = await alwaysPostFixture();
  try {
    const orderId = `${f.prefix}-order`;
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          ${status}::"salesOrderStatus", ${JSON.stringify({ tipo: orderType })}::jsonb,
          ${f.companyId}, ${USER})`.execute(trx);
      if (rules) {
        for (const step of STEPS) {
          await sql`
            INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId",
              "lowerBoundAmount", "companyId", "createdBy")
            VALUES (${`salesOrder${step}`}::"approvalDocumentType", true, ${USER}, 0,
              ${f.companyId}, ${USER})`.execute(trx);
        }
      }
    });
    await run(f, orderId);
  } finally {
    await f.cleanup();
  }
}

const downPayment = (f: Fixture, orderId: string, amount = 100) =>
  sql<{ id: string }>`
    INSERT INTO "salesOrderDownPayment" ("salesOrderId", amount, "paymentDate",
      "receiptPath", "receiptMimeType", "companyId", "createdBy")
    VALUES (${orderId}, ${amount}, '2026-12-01', 'sales-orders/x/receipt.pdf',
      'application/pdf', ${f.companyId}, ${USER})
    RETURNING id`
    .execute(f.db)
    .then((r) => r.rows[0]!.id);

const decide = (
  f: Fixture,
  id: string,
  status: "Validated" | "Rejected",
  notes: string | null = null
) =>
  sql`UPDATE "salesOrderDownPayment" SET status = ${status}::"downPaymentStatus",
      "decisionBy" = ${USER}, "decisionAt" = now(), "decisionNotes" = ${notes}
      WHERE id = ${id} AND "companyId" = ${f.companyId}`.execute(f.db);

const approve = (
  f: Fixture,
  orderId: string,
  step: Step,
  notes: string | null = null
) =>
  sql`INSERT INTO "approvalRequest" ("documentType", "documentId", status,
      "requestedBy", "requestNotes", "decisionBy", "decisionAt", "decisionNotes",
      "companyId", "createdBy")
    VALUES (${`salesOrder${step}`}::"approvalDocumentType", ${orderId}, 'Approved',
      ${USER}, 'motivo', ${USER}, now(), ${notes}, ${f.companyId}, ${USER})`.execute(
    f.db
  );

const move = (f: Fixture, orderId: string, status: string) =>
  sql`UPDATE "salesOrder" SET status = ${status}::"salesOrderStatus",
      "updatedBy" = ${USER} WHERE id = ${orderId}`.execute(f.db);

const statusOf = (f: Fixture, orderId: string) =>
  sql<{ status: string }>`SELECT status FROM "salesOrder" WHERE id = ${orderId}`
    .execute(f.db)
    .then((r) => r.rows[0]!.status);

describe("down payments", () => {
  databaseTest("need an amount above zero and a receipt", () =>
    withOrder(async (f, orderId) => {
      await expect(downPayment(f, orderId, 0)).rejects.toThrow(/amount/i);
      await expect(
        sql`INSERT INTO "salesOrderDownPayment" ("salesOrderId", amount,
          "paymentDate", "receiptPath", "receiptMimeType", "companyId", "createdBy")
          VALUES (${orderId}, 10, '2026-12-01', ' ', 'application/pdf',
          ${f.companyId}, ${USER})`.execute(f.db)
      ).rejects.toThrow(/receipt/i);
    })
  );

  databaseTest("are refused on a production or a cancelled order", async () => {
    await withOrder(
      async (f, orderId) => {
        await expect(downPayment(f, orderId)).rejects.toThrow(
          /DOWN_PAYMENT_NOT_APPLICABLE/
        );
      },
      { orderType: "produccion" }
    );
    await withOrder(
      async (f, orderId) => {
        await expect(downPayment(f, orderId)).rejects.toThrow(
          /DOWN_PAYMENT_NOT_APPLICABLE/
        );
      },
      { status: "Cancelled" }
    );
  });

  databaseTest("are decided once, and a rejection needs a reason", () =>
    withOrder(async (f, orderId) => {
      const id = await downPayment(f, orderId);
      await expect(decide(f, id, "Rejected", "  ")).rejects.toThrow();
      await decide(f, id, "Validated");
      await expect(decide(f, id, "Rejected", "changed")).rejects.toThrow(
        /DOWN_PAYMENT_DECIDED/
      );
    })
  );

  databaseTest("are never edited after they are registered", () =>
    withOrder(async (f, orderId) => {
      const id = await downPayment(f, orderId);
      await expect(
        sql`UPDATE "salesOrderDownPayment" SET amount = 999 WHERE id = ${id}`.execute(
          f.db
        )
      ).rejects.toThrow(/DOWN_PAYMENT_IMMUTABLE/);
    })
  );
});

describe("the three authorizations", () => {
  databaseTest("supply needs a validated down payment", () =>
    withOrder(async (f, orderId) => {
      const id = await downPayment(f, orderId);
      await expect(approve(f, orderId, "Supply")).rejects.toThrow(
        /APPROVAL_NEEDS_DOWN_PAYMENT/
      );
      await decide(f, id, "Validated");
      await approve(f, orderId, "Supply");
    })
  );

  databaseTest("go in order, and production needs a measured order", () =>
    withOrder(
      async (f, orderId) => {
        await decide(f, await downPayment(f, orderId), "Validated");
        await expect(approve(f, orderId, "Production")).rejects.toThrow(
          /APPROVAL_OUT_OF_ORDER/
        );
        await approve(f, orderId, "Supply");
        await expect(approve(f, orderId, "Production")).rejects.toThrow(
          /APPROVAL_NOT_MEASURED/
        );
        await move(f, orderId, "Measured");
        await approve(f, orderId, "Production");
      },
      { status: "Confirmed" }
    )
  );

  databaseTest("delivery needs a note", () =>
    withOrder(async (f, orderId) => {
      await decide(f, await downPayment(f, orderId), "Validated");
      await approve(f, orderId, "Supply");
      await approve(f, orderId, "Production");
      await expect(approve(f, orderId, "Delivery", " ")).rejects.toThrow(
        /APPROVAL_NEEDS_NOTE/
      );
      await approve(f, orderId, "Delivery", "credit confirmed");
    })
  );

  databaseTest("do not apply to a production order", () =>
    withOrder(
      async (f, orderId) => {
        await expect(approve(f, orderId, "Supply")).rejects.toThrow(
          /APPROVAL_NOT_APPLICABLE/
        );
      },
      { orderType: "produccion" }
    )
  );

  databaseTest("authorizing does not move the order", () =>
    withOrder(async (f, orderId) => {
      await decide(f, await downPayment(f, orderId), "Validated");
      await approve(f, orderId, "Supply");
      expect(await statusOf(f, orderId)).toBe("Measured");
    })
  );
});

describe("order state", () => {
  databaseTest("production needs the down payment and the approval", () =>
    withOrder(async (f, orderId) => {
      await expect(move(f, orderId, "In Production")).rejects.toThrow(
        /ORDER_WITHOUT_DOWN_PAYMENT/
      );
      await decide(f, await downPayment(f, orderId), "Validated");
      await expect(move(f, orderId, "In Production")).rejects.toThrow(
        /ORDER_WITHOUT_PRODUCTION_APPROVAL/
      );
      await approve(f, orderId, "Supply");
      await approve(f, orderId, "Production");
      await move(f, orderId, "In Production");
      expect(await statusOf(f, orderId)).toBe("In Production");
    })
  );

  databaseTest("cancelling needs an approved request", () =>
    withOrder(async (f, orderId) => {
      await expect(move(f, orderId, "Cancelled")).rejects.toThrow(
        /ORDER_CANCELLATION_NOT_APPROVED/
      );
      await approve(f, orderId, "Cancellation");
      await move(f, orderId, "Cancelled");
      expect(await statusOf(f, orderId)).toBe("Cancelled");
    })
  );

  databaseTest("every change of state is logged with its actor", () =>
    withOrder(
      async (f, orderId) => {
        await move(f, orderId, "Measuring");
        const { rows } = await sql<{
          fromStatus: string;
          toStatus: string;
          createdBy: string;
        }>`SELECT "fromStatus", status AS "toStatus", "createdBy" FROM "salesOrderStatusHistory"
           WHERE "salesOrderId" = ${orderId}`.execute(f.db);
        expect(rows).toEqual([
          { fromStatus: "Confirmed", toStatus: "Measuring", createdBy: USER }
        ]);
      },
      { status: "Confirmed" }
    )
  );

  databaseTest("a company without rules keeps Carbon's behaviour", () =>
    withOrder(
      async (f, orderId) => {
        await move(f, orderId, "In Production");
        await move(f, orderId, "Cancelled");
        expect(await statusOf(f, orderId)).toBe("Cancelled");
      },
      { rules: false }
    )
  );
});

describe("requests", () => {
  const pending = (f: Fixture, orderId: string, notes: string | null) =>
    sql`INSERT INTO "approvalRequest" ("documentType", "documentId", status,
        "requestedBy", "requestNotes", "companyId", "createdBy")
      VALUES ('salesOrderCancellation', ${orderId}, 'Pending', ${USER}, ${notes},
        ${f.companyId}, ${USER})`.execute(f.db);

  databaseTest("a cancellation needs a reason and only one waits", () =>
    withOrder(async (f, orderId) => {
      await expect(pending(f, orderId, "  ")).rejects.toThrow(
        /CANCELLATION_NEEDS_REASON/
      );
      await pending(f, orderId, "client withdrew");
      await expect(pending(f, orderId, "again")).rejects.toThrow(/unique/i);
    })
  );
});

describe("the approvals engine", () => {
  const ask = (f: Fixture, orderId: string, step: Step) =>
    sql<{ id: string }>`
      INSERT INTO "approvalRequest" ("documentType", "documentId", status,
        "requestedBy", "requestNotes", "companyId", "createdBy")
      VALUES (${`salesOrder${step}`}::"approvalDocumentType", ${orderId}, 'Pending',
        ${USER}, 'client withdrew', ${f.companyId}, ${USER})
      RETURNING id`
      .execute(f.db)
      .then((r) => r.rows[0]!.id);

  databaseTest("approving a cancellation cancels the order", () =>
    withOrder(async (f, orderId) => {
      const id = await ask(f, orderId, "Cancellation");
      expect((await approveRequest(f.db, id, USER, "ok")).error).toBeNull();
      expect(await statusOf(f, orderId)).toBe("Cancelled");
      const again = await approveRequest(f.db, id, USER);
      expect(again.error?.code).toBe("not-pending");
    })
  );

  databaseTest("rejecting a cancellation leaves the order", () =>
    withOrder(async (f, orderId) => {
      const id = await ask(f, orderId, "Cancellation");
      expect((await rejectRequest(f.db, id, USER, "no")).error).toBeNull();
      expect(await statusOf(f, orderId)).toBe("Measured");
    })
  );

  databaseTest("an authorization out of order is refused and stays pending", () =>
    withOrder(async (f, orderId) => {
      const id = await ask(f, orderId, "Production");
      const result = await approveRequest(f.db, id, USER);
      expect(result.error?.message).toMatch(/APPROVAL_OUT_OF_ORDER/);
      const { rows } = await sql<{ status: string }>`
        SELECT status FROM "approvalRequest" WHERE id = ${id}`.execute(f.db);
      expect(rows[0]!.status).toBe("Pending");
    })
  );
});
