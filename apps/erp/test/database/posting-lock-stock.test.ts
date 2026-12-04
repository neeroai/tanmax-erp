// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Runs against the local database (SUPABASE_DB_URL); skipped without one.
// While another system keeps a company's books (companySettings.postingLocked),
// a stock or production posting is refused and leaves its document as it was:
// same status, no journal, ledger or cost rows, nothing half written.

import { sql } from "kysely";
import { expect } from "vitest";
import {
  alwaysPostFixture,
  draftReceiptFromPurchaseOrder,
  type Fixture,
  jobFixture,
  seed,
  stockPart,
  USER,
  unwrap,
  workCenterFixture
} from "./fixtures/always-post";
import { handlesOf } from "./fixtures/handles";
import { databaseTest } from "./fixtures/local-database";
import { projectPostingFixture } from "./fixtures/project-posting";
import {
  issueMaterial,
  postInventoryAdjustment,
  postReceipt,
  postShipment,
  postStockTransfer
} from "../../app/modules/inventory/inventory.service";
import { postProductionEvent } from "../../app/modules/production/production.service";
import {
  postProjectStockTransfer,
  postTimesheet
} from "../../app/modules/projects/projects.service";
import {
  importStockQuantities,
  invokeCreate,
  invokePosting
} from "../../app/modules/shared/shared.service";
import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

const LOCK_REFUSAL = /Posting is locked/;

type Db = Fixture["db"];

/** The rows a posting writes, counted for one company. */
async function ledgerCounts(db: Db, companyId: string) {
  const count = async (
    table: "journal" | "journalLine" | "itemLedger" | "costLedger"
  ) =>
    Number(
      (
        await db
          .selectFrom(table)
          .select(sql<number>`count(*)::int`.as("n"))
          .where("companyId", "=", companyId)
          .executeTakeFirstOrThrow()
      ).n
    );
  return {
    journal: await count("journal"),
    journalLine: await count("journalLine"),
    itemLedger: await count("itemLedger"),
    costLedger: await count("costLedger")
  };
}

async function setLock(db: Db, companyId: string, locked: boolean) {
  await db
    .updateTable("companySettings")
    .set({ postingLocked: locked })
    .where("id", "=", companyId)
    .execute();
}

/** Locks the company, runs the posting, and returns what it said with the
 *  document and the ledger counts from before and after. The posting is
 *  refused when `message` names the lock and `after` equals `before`. */
async function postWhileLocked<D>(
  c: { db: Db; companyId: string },
  document: () => Promise<D>,
  post: () => Promise<string>
) {
  const before = { document: await document(), counts: await ledgerCounts(c.db, c.companyId) };
  await setLock(c.db, c.companyId, true);
  let message: string;
  try {
    message = await post();
  } finally {
    await setLock(c.db, c.companyId, false);
  }
  const after = { document: await document(), counts: await ledgerCounts(c.db, c.companyId) };
  return { before, after, message };
}

/** The error text of a posting result, or of what it threw. */
async function said(
  run: () => PromiseLike<{ error: { message: string } | null }>
): Promise<string> {
  try {
    return (await run()).error?.message ?? "";
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

function expectRefused<D>(
  result: Awaited<ReturnType<typeof postWhileLocked<D>>>,
  untouched: D
) {
  expect(result.message).toMatch(LOCK_REFUSAL);
  expect(result.before.document).toEqual(untouched);
  expect(result.after).toEqual(result.before);
}

databaseTest(
  "a locked company refuses a purchase receipt and the receipt stays a draft",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const receiptId = await draftReceiptFromPurchaseOrder(f);
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("receipt")
            .select("status")
            .where("id", "=", receiptId)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-receipt",
              { type: "post", receiptId },
              postReceipt
            )
          )
      );
      expectRefused(result, { status: "Draft" });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a sales shipment and the shipment stays a draft",
  async () => {
    const f = await alwaysPostFixture();
    try {
      await stockPart(f, 10);
      const salesOrderId = `${f.prefix}-so-1`;
      await seed(f, async (trx) => {
        await trx
          .insertInto("salesOrder")
          .values({
            id: salesOrderId,
            salesOrderId: "SO-1",
            customerId: f.customerId,
            currencyCode: "USD",
            exchangeRate: 1,
            locationId: f.locationId,
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
        await trx
          .insertInto("salesOrderShipment")
          .values({ id: salesOrderId, companyId: f.companyId })
          .execute();
        await trx
          .insertInto("salesOrderLine")
          .values({
            salesOrderId,
            salesOrderLineType: "Part",
            itemId: f.partId,
            saleQuantity: 4,
            unitPrice: 25,
            methodType: "Pull from Inventory",
            unitOfMeasureCode: "EA",
            locationId: f.locationId,
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
      });
      const shipment = unwrap(
        await invokeCreate(handlesOf(f.ctx), {
          type: "shipmentFromSalesOrder",
          salesOrderId,
          locationId: f.locationId
        })
      );
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("shipment")
            .select("status")
            .where("id", "=", shipment.id)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-shipment",
              { type: "post", shipmentId: shipment.id },
              postShipment
            )
          )
      );
      expectRefused(result, { status: "Draft" });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses an inventory adjustment and writes no stock",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const result = await postWhileLocked(
        f,
        async () => null,
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-inventory-adjustment",
              {
                adjustmentType: "Positive Adjmt.",
                itemId: f.partId,
                locationId: f.locationId,
                quantity: 5
              },
              postInventoryAdjustment
            )
          )
      );
      expectRefused(result, null);
      expect(result.after.counts.itemLedger).toBe(0);
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a stock transfer pick and the transfer stays released",
  async () => {
    const f = await alwaysPostFixture();
    try {
      await stockPart(f, 10);
      const binB = `${f.prefix}-bin-b`;
      const stockTransferId = `${f.prefix}-st-1`;
      const stockTransferLineId = `${f.prefix}-stl-1`;
      await seed(f, async (trx) => {
        await trx
          .insertInto("storageUnit")
          .values({
            id: binB,
            name: "Bin B",
            locationId: f.locationId,
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
        await trx
          .insertInto("stockTransfer")
          .values({
            id: stockTransferId,
            stockTransferId: "ST-1",
            locationId: f.locationId,
            status: "Released",
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
        await trx
          .insertInto("stockTransferLine")
          .values({
            id: stockTransferLineId,
            stockTransferId,
            itemId: f.partId,
            quantity: 3,
            fromStorageUnitId: null,
            toStorageUnitId: binB,
            companyId: f.companyId,
            createdBy: USER
          })
          .execute();
      });
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("stockTransfer")
            .select("status")
            .where("id", "=", stockTransferId)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-stock-transfer",
              {
                type: "inventory",
                stockTransferId,
                stockTransferLineId,
                quantity: 3,
                locationId: f.locationId
              },
              postStockTransfer
            )
          )
      );
      expectRefused(result, { status: "Released" });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a production event and the event is not posted to the ledger",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const workCenterId = await workCenterFixture(f);
      const job = await jobFixture(f, "1");
      const event = await f.db
        .insertInto("productionEvent")
        .values({
          jobOperationId: job.operationId,
          type: "Labor",
          startTime: sql<string>`now() - interval '1 hour'`,
          endTime: sql<string>`now()`,
          workCenterId,
          employeeId: USER,
          companyId: f.companyId,
          createdBy: USER
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("productionEvent")
            .select("postedToGL")
            .where("id", "=", event.id)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-production-event",
              { productionEventId: event.id },
              postProductionEvent
            )
          )
      );
      expectRefused(result, { postedToGL: false });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a job operation backflush and the material stays unissued",
  async () => {
    const f = await alwaysPostFixture();
    try {
      await stockPart(f, 10);
      const job = await jobFixture(f, "1");
      const result = await postWhileLocked(
        f,
        async () => {
          const row = await f.db
            .selectFrom("jobMaterial")
            .select("quantityIssued")
            .where("id", "=", job.materialId)
            .executeTakeFirstOrThrow();
          return { quantityIssued: Number(row.quantityIssued) };
        },
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "issue",
              { type: "jobOperation", id: job.operationId, quantity: 1 },
              issueMaterial
            )
          )
      );
      expectRefused(result, { quantityIssued: 0 });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a project stock transfer and the transfer stays approved",
  async () => {
    const f = await projectPostingFixture({ costTreatment: "Expense" });
    try {
      await f.enableProjectStock();
      const { itemId, locationId } = await f.addStockedItem("move", {
        quantity: 10,
        unitCost: 10
      });
      const id = `${f.prefix}-pst-1`;
      await f.db.transaction().execute(async (trx) => {
        await sql`SET LOCAL "app.sync_in_progress" = 'true'`.execute(trx);
        await trx
          .insertInto("projectStockTransfer")
          .values({
            id,
            projectStockTransferId: `${f.prefix}-PST-1`,
            type: "Transfer",
            status: "Approved",
            toProjectId: f.projectId,
            locationId,
            reason: "Test",
            companyId: f.companyId,
            createdBy: "system"
          })
          .execute();
        await trx
          .insertInto("projectStockTransferLine")
          .values({
            projectStockTransferId: id,
            itemId,
            quantity: 3,
            companyId: f.companyId,
            createdBy: "system"
          })
          .execute();
      });
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("projectStockTransfer")
            .select(["status", "postedAt"])
            .where("id", "=", id)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-project-stock-transfer",
              { projectStockTransferId: id },
              postProjectStockTransfer
            )
          )
      );
      expectRefused(result, { status: "Approved", postedAt: null });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a timesheet posting and the entry stays submitted",
  async () => {
    const f = await projectPostingFixture({ costTreatment: "Expense" });
    try {
      const entry = await f.db
        .insertInto("timesheetEntry")
        .values({
          employeeId: "system",
          entryDate: "2026-10-05",
          projectId: f.projectId,
          projectElementId: f.elementId,
          laborCategoryId: f.laborCategoryId,
          hours: 6,
          status: "Submitted",
          companyId: f.companyId,
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const result = await postWhileLocked(
        f,
        async () =>
          f.db
            .selectFrom("timesheetEntry")
            .select(["status", "postedAt"])
            .where("id", "=", entry.id)
            .executeTakeFirstOrThrow(),
        () =>
          said(() =>
            invokePosting(
              handlesOf(f.ctx),
              "post-timesheet",
              { timesheetEntryIds: [entry.id] },
              postTimesheet
            )
          )
      );
      expectRefused(result, { status: "Submitted", postedAt: null });
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a stock quantity import and adds no stock",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const summary = {
        inserted: 0,
        updated: 0,
        errors: [] as { row: number; reason: string }[],
        skipped: [] as { row: number; reason: string }[]
      };
      const result = await postWhileLocked(
        f,
        async () => null,
        async () => {
          let thrown = "";
          try {
            await importStockQuantities(
              f.db,
              // The stock importer never reads its Supabase client.
              undefined as unknown as SupabaseClient<Database>,
              {
                table: "inventoryQuantity",
                mappedRecords: [
                  {
                    readableId: `${f.prefix}-PART`,
                    locationId: f.locationId,
                    quantity: "3"
                  }
                ],
                companyId: f.companyId,
                userId: USER,
                summary
              }
            );
          } catch (error) {
            thrown = error instanceof Error ? error.message : String(error);
          }
          return [thrown, ...summary.errors.map((e) => e.reason)].join(" ");
        }
      );
      expectRefused(result, null);
      expect(summary.inserted).toBe(0);
      expect(summary.updated).toBe(0);
    } finally {
      await setLock(f.db, f.companyId, false);
      await f.cleanup();
    }
  }
);
