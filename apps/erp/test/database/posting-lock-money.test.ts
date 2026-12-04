// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// A company whose books another system keeps (`companySettings.postingLocked`)
// must refuse every money posting AND leave the document as it was: a refusal
// that first flips the status, or leaves a journal behind, is a half-posted
// document nobody can finish. Each case builds the document unlocked, locks
// the company, runs the real operation and compares the document and the
// ledger row counts with what they were.

import { sql } from "kysely";
import { expect } from "vitest";
import {
  postChargeTransaction,
  postJournalEntry,
  postReimbursementTransaction,
  activateAccounting
} from "../../app/modules/accounting/accounting.service";
import {
  postMemoTransaction,
  postPaymentTransaction,
  postPurchaseInvoice,
  postSalesInvoice
} from "../../app/modules/invoicing/invoicing.service";
import { invokePosting } from "../../app/modules/shared/shared.service";
import { saveOpeningTrialBalance } from "@carbon/database/accounting-cutover-reads";
import {
  activationFixture,
  USER as ACTIVATION_USER
} from "./fixtures/activation";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { handlesOf } from "./fixtures/handles";
import { databaseTest } from "./fixtures/local-database";
import { postgrestTest } from "./fixtures/local-supabase";
import { paymentFixture } from "./fixtures/payment";
import { chargeFixture } from "./fixtures/post-charge";
import { reimbursementFixture } from "./fixtures/post-reimbursement";

const LOCK_MESSAGE = "Posting is locked";

type Db = Awaited<ReturnType<typeof alwaysPostFixture>>["db"];

/** The rows a posting writes, for one company. */
async function ledgerCounts(db: Db, companyId: string) {
  const count = async (table: string) => {
    const { rows } = await sql<{ n: string }>`
      SELECT count(*)::text AS n FROM ${sql.id(table)}
      WHERE "companyId" = ${companyId}`.execute(db);
    return Number(rows[0]!.n);
  };
  return {
    journal: await count("journal"),
    journalLine: await count("journalLine"),
    itemLedger: await count("itemLedger"),
    costLedger: await count("costLedger")
  };
}

async function lock(db: Db, companyId: string) {
  await sql`UPDATE "companySettings" SET "postingLocked" = true WHERE id = ${companyId}`.execute(
    db
  );
}

/** A Draft service invoice to the fixture's customer for 100. */
async function draftSalesInvoice(f: Awaited<ReturnType<typeof alwaysPostFixture>>) {
  const invoiceId = `${f.prefix}-sales-invoice`;
  await seed(f, async (trx) => {
    await trx
      .insertInto("salesInvoice")
      .values({
        id: invoiceId,
        invoiceId: "INV-1",
        customerId: f.customerId,
        currencyCode: "USD",
        exchangeRate: 1,
        status: "Draft",
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("salesInvoiceShipment")
      .values({
        id: invoiceId,
        shippingCost: 0,
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("salesInvoiceLine")
      .values({
        invoiceId,
        invoiceLineType: "Service",
        itemId: f.serviceId,
        quantity: 1,
        unitPrice: 100,
        exchangeRate: 1,
        unitOfMeasureCode: "EA",
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
  });
  return invoiceId;
}

/** A Draft purchase invoice from the fixture's supplier: one G/L line of 60. */
async function draftPurchaseInvoice(
  f: Awaited<ReturnType<typeof alwaysPostFixture>>
) {
  const invoiceId = `${f.prefix}-purchase-invoice`;
  await seed(f, async (trx) => {
    const interaction = await trx
      .insertInto("supplierInteraction")
      .values({ supplierId: f.supplierId, companyId: f.companyId })
      .returning("id")
      .executeTakeFirstOrThrow();
    await trx
      .insertInto("purchaseInvoice")
      .values({
        id: invoiceId,
        invoiceId: "PI-1",
        supplierId: f.supplierId,
        supplierInteractionId: interaction.id,
        currencyCode: "USD",
        exchangeRate: 1,
        status: "Draft",
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
    await trx
      .insertInto("purchaseInvoiceDelivery")
      .values({ id: invoiceId, companyId: f.companyId })
      .execute();
    await trx
      .insertInto("purchaseInvoiceLine")
      .values({
        invoiceId,
        invoiceLineType: "G/L Account",
        accountId: f.account("supplies"),
        quantity: 1,
        supplierUnitPrice: 60,
        exchangeRate: 1,
        companyId: f.companyId,
        createdBy: USER
      })
      .execute();
  });
  return invoiceId;
}

databaseTest(
  "a locked company refuses a sales invoice posting and leaves the invoice Draft",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const invoiceId = await draftSalesInvoice(f);
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      const result = await invokePosting(
        handlesOf(f.ctx),
        "post-sales-invoice",
        { type: "post", invoiceId },
        postSalesInvoice
      );

      expect(result.error?.message).toContain(LOCK_MESSAGE);
      const invoice = await f.db
        .selectFrom("salesInvoice")
        .select(["status"])
        .where("id", "=", invoiceId)
        .executeTakeFirstOrThrow();
      expect(invoice.status).toEqual("Draft");
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a purchase invoice posting and leaves the invoice Draft",
  async () => {
    const f = await alwaysPostFixture();
    try {
      const invoiceId = await draftPurchaseInvoice(f);
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      const result = await invokePosting(
        handlesOf(f.ctx),
        "post-purchase-invoice",
        { type: "post", invoiceId },
        postPurchaseInvoice
      );

      expect(result.error?.message).toContain(LOCK_MESSAGE);
      const invoice = await f.db
        .selectFrom("purchaseInvoice")
        .select(["status"])
        .where("id", "=", invoiceId)
        .executeTakeFirstOrThrow();
      expect(invoice.status).toEqual("Draft");
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a payment posting and leaves the payment Draft",
  async () => {
    const f = await paymentFixture();
    try {
      const paymentId = await f.payment();
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      await expect(
        postPaymentTransaction(f.db, { ...f.args, paymentId })
      ).rejects.toThrow(LOCK_MESSAGE);

      const payment = await f.db
        .selectFrom("payment")
        .select(["status"])
        .where("id", "=", paymentId)
        .executeTakeFirstOrThrow();
      expect(payment.status).toEqual("Draft");
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a credit memo posting and leaves the memo Draft",
  async () => {
    const f = await paymentFixture();
    try {
      const memoId = `${f.companyId}-memo`;
      await f.db
        .updateTable("accountDefault")
        .set({ salesDiscountAccount: f.account("discount") })
        .where("companyId", "=", f.companyId)
        .execute();
      await f.db
        .insertInto("memo")
        .values({
          id: memoId,
          memoId: "CREDIT-55",
          companyId: f.companyId,
          customerId: f.customerId,
          direction: "Credit",
          memoDate: "2026-09-07",
          currencyCode: "EUR",
          exchangeRate: 1.1,
          amount: 55,
          createdBy: "system"
        })
        .execute();
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      await expect(
        postMemoTransaction(f.db, { ...f.args, memoId })
      ).rejects.toThrow(LOCK_MESSAGE);

      const memo = await f.db
        .selectFrom("memo")
        .select(["status", "journalId"])
        .where("id", "=", memoId)
        .executeTakeFirstOrThrow();
      expect(memo).toEqual({ status: "Draft", journalId: null });
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a charge posting and leaves the charge Draft",
  async () => {
    const f = await chargeFixture();
    try {
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      await expect(postChargeTransaction(f.db, f.args)).rejects.toThrow(
        LOCK_MESSAGE
      );

      const charge = await f.db
        .selectFrom("charge")
        .select(["status", "journalId"])
        .where("id", "=", f.chargeId)
        .executeTakeFirstOrThrow();
      expect(charge).toEqual({ status: "Draft", journalId: null });
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company refuses a reimbursement posting and leaves the reimbursement Draft",
  async () => {
    const f = await reimbursementFixture();
    try {
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      await expect(
        postReimbursementTransaction(f.db, f.args)
      ).rejects.toThrow(LOCK_MESSAGE);

      const reimbursement = await f.db
        .selectFrom("reimbursement")
        .select(["status", "journalId"])
        .where("id", "=", f.reimbursementId)
        .executeTakeFirstOrThrow();
      expect(reimbursement).toEqual({ status: "Draft", journalId: null });
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

postgrestTest(
  "a locked company refuses to post a manual journal entry and leaves it Draft",
  async (client) => {
    const f = await paymentFixture();
    try {
      const journal = await f.db
        .insertInto("journal")
        .values({
          companyId: f.companyId,
          journalEntryId: "LOCKED-MANUAL",
          sourceType: "Manual",
          status: "Draft",
          postingDate: "2026-09-15",
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await f.db
        .insertInto("journalLine")
        .values(
          [
            { accountId: f.account("bank"), amount: 10 },
            { accountId: f.account("sales"), amount: 10 }
          ].map((line) => ({
            ...line,
            companyId: f.companyId,
            journalId: journal.id,
            quantity: 1,
            journalLineReference: journal.id
          }))
        )
        .execute();
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      const result = await postJournalEntry(client, journal.id, "system");

      expect(result.error?.message).toContain(LOCK_MESSAGE);
      const row = await f.db
        .selectFrom("journal")
        .select(["status", "postedAt"])
        .where("id", "=", journal.id)
        .executeTakeFirstOrThrow();
      expect(row).toEqual({ status: "Draft", postedAt: null });
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "a locked company cannot set up accounting and keeps its cutover empty",
  async () => {
    const f = await activationFixture();
    try {
      await f.db
        .updateTable("accountDefault")
        .set({ scrapAccount: f.account("scrap") })
        .where("companyId", "=", f.companyId)
        .execute();
      const args = { companyId: f.companyId, cutoverDate: f.cutoverDate };
      await saveOpeningTrialBalance(f.db, {
        ...args,
        userId: ACTIVATION_USER,
        lines: []
      });
      const read = () =>
        f.db
          .selectFrom("companySettings")
          .select([
            sql<string | null>`"accountingActivatedAt"::text`.as(
              "accountingActivatedAt"
            ),
            sql<string | null>`"accountingCutoverDate"::text`.as(
              "accountingCutoverDate"
            ),
            "accountingEnabled"
          ])
          .where("id", "=", f.companyId)
          .executeTakeFirstOrThrow();
      const settingsBefore = await read();
      const before = await ledgerCounts(f.db, f.companyId);
      await lock(f.db, f.companyId);

      const result = await invokePosting(
        handlesOf(f.ctx),
        "activate-accounting",
        { ...args, confirmation: f.companyName },
        activateAccounting
      );

      expect(result.error?.message).toContain("Accounting cannot be set up");
      expect(await read()).toEqual(settingsBefore);
      expect(await ledgerCounts(f.db, f.companyId)).toEqual(before);
    } finally {
      await f.cleanup();
    }
  }
);
