// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import {
  insertAuditLogEntries,
  isAuditLogEnabled
} from "@tanmax/plataforma/audit.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { EDITABLE_STATUSES } from "~/modules/sales/quotes.tanmax.estados";
import {
  auditRefusal,
  planPartidaEdit
} from "~/modules/sales/quotes.tanmax.partidas";
import type { PartidaEdit } from "~/modules/sales/quotes.tanmax.partidas";
import { revisionRefusal } from "~/modules/sales/quotes.tanmax.revisiones";
import {
  claimQuoteEdit,
  deleteQuoteLinePrices,
  editQuoteLineQuantity,
  getQuote,
  getQuoteRevisionState,
  getQuoteLinePrices,
  QUOTE_BEING_EDITED,
  updateQuoteLineQuantity,
  upsertQuoteLinePrices
} from "~/modules/sales/sales.service";
import type { PriceTraceStep } from "~/modules/sales/types";
import { getDatabaseClient } from "~/services/database.server";

const logger = getLogger("erp", "quoteid-lineid-partida");

// Tanmax v1: only a quote in review (Draft) accepts edits; a sent quote is immutable (COT-D6, COT-D10).

const fail = (error: string, status: number) =>
  data({ ok: false as const, error }, { status });

/** A missing or empty field is "not edited"; anything else must be a number. */
const field = (value: FormDataEntryValue | null) =>
  value === null || value === "" ? undefined : Number(value);

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);

  const { client, companyId, userId } = await authorize(request, {
    "sales.quotes": "Edit"
  });

  const { quoteId, lineId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");
  if (!lineId) throw new Error("Could not find lineId");

  const quote = await getQuote(client, quoteId);
  if (quote.error || !quote.data) {
    logger.error("Failed to load quote", { error: quote.error, quoteId });
    return fail("Failed to load quote", 400);
  }
  if (!EDITABLE_STATUSES.includes(quote.data.status ?? "")) {
    return fail("Only quotes in review can be edited", 403);
  }
  const revisions = await getQuoteRevisionState(client, companyId, quoteId);
  if (revisions.error) {
    logger.error("Failed to load quote revisions", {
      error: revisions.error,
      quoteId
    });
    return fail("Failed to load quote", 400);
  }
  const replaced = revisionRefusal("partida", revisions.data);
  if (replaced) return fail(replaced, 400);

  // Nobody saves over somebody else's edit (COT-A5).
  const holder = await claimQuoteEdit(getDatabaseClient(), {
    companyId,
    quoteId,
    userId
  });
  if (holder !== null && holder !== userId) {
    return fail(QUOTE_BEING_EDITED, 409);
  }

  const line = await client
    .from("quoteLine")
    .select("id, quantity")
    .eq("id", lineId)
    .eq("quoteId", quoteId)
    .eq("companyId", companyId)
    .single();
  if (line.error || !line.data) {
    logger.error("Failed to load quote line", { error: line.error, lineId });
    return fail("Failed to load quote line", 400);
  }

  const prices = await getQuoteLinePrices(client, lineId);
  if (prices.error) {
    logger.error("Failed to load quote line prices", {
      error: prices.error,
      lineId
    });
    return fail("Failed to load quote line prices", 400);
  }

  const formData = await request.formData();
  const edit: PartidaEdit = {
    cantidad: field(formData.get("cantidad")),
    descuentoPct: field(formData.get("descuentoPct")),
    unitPrice: field(formData.get("unitPrice"))
  };

  const quantity = (line.data.quantity ?? []).map(Number);
  const row =
    prices.data.find((p) => Number(p.quantity) === quantity[0]) ??
    prices.data[0];

  const plan = planPartidaEdit({
    quantity,
    price: row
      ? {
          quantity: Number(row.quantity),
          unitPrice: Number(row.unitPrice),
          discountPercent: Number(row.discountPercent)
        }
      : null,
    edit
  });
  if (!plan.ok) return fail(plan.reason, 400);

  // An edited price always stays audited: refuse it while the log is off.
  if (plan.price && plan.unitPriceChange) {
    let auditLogEnabled = false;
    try {
      auditLogEnabled = await isAuditLogEnabled(client, companyId);
    } catch (err) {
      logger.error("Failed to read the audit log setting", {
        error: err,
        lineId
      });
      return fail("Failed to update quote line price", 400);
    }
    const refusal = auditRefusal({ unitPriceEdited: true, auditLogEnabled });
    if (refusal) return fail(refusal, 409);
  }

  // A typed quantity records its author under the line's lock (COT-B6).
  const typed = edit.cantidad !== undefined;
  const update = typed
    ? await editQuoteLineQuantity(getDatabaseClient(), {
        companyId,
        quoteId,
        lineId,
        quantity: plan.quantity,
        userId,
        at: datetime.timestamp()
      }).then((result) =>
        result.ok ? { error: null } : { error: new Error(result.reason) }
      )
    : await updateQuoteLineQuantity(
        client,
        companyId,
        lineId,
        plan.quantity,
        userId
      );
  if (update.error) {
    logger.error("Failed to update quote line quantity", {
      error: update.error,
      lineId
    });
    return fail("Failed to update quote line", 400);
  }

  if (plan.price) {
    const change = plan.unitPriceChange;
    const editedAt = new Date().toISOString();
    const write = (
      price: { quantity: number; unitPrice: number; discountPercent: number },
      stamp: {
        priceSource?: "system" | "manual";
        updatedBy?: string | null;
        updatedAt?: string | null;
        priceTrace: PriceTraceStep[] | null;
      }
    ) =>
      upsertQuoteLinePrices(getDatabaseClient(), companyId, quoteId, lineId, [
        {
          quoteLineId: lineId,
          quantity: price.quantity,
          unitPrice: price.unitPrice,
          discountPercent: price.discountPercent,
          createdBy: userId,
          ...stamp
        }
      ]);

    try {
      await write(
        plan.price,
        change
          ? {
              // A hand-set price: the trace of the old price no longer explains it.
              priceSource: "manual",
              updatedBy: userId,
              updatedAt: editedAt,
              priceTrace: null
            }
          : {
              // An omitted trace is not carried over; it still explains this unit price.
              priceTrace: (row?.priceTrace as PriceTraceStep[] | null) ?? null,
              updatedBy: row?.updatedBy ?? null,
              updatedAt: row?.updatedAt ?? null
            }
      );
    } catch (err) {
      logger.error("Failed to write quote line price", { error: err, lineId });
      // Put the quantity back so the line and its price row stay in step.
      const revert = await updateQuoteLineQuantity(
        client,
        companyId,
        lineId,
        quantity,
        userId
      );
      if (revert.error) {
        logger.error("Failed to revert quote line quantity", {
          error: revert.error,
          lineId
        });
      }
      return fail("Failed to update quote line price", 400);
    }

    if (change) {
      // The audit table exists only while the company has the audit log on.
      let audited = true;
      try {
        if (await isAuditLogEnabled(client, companyId)) {
          await insertAuditLogEntries(client, companyId, [
            {
              tableName: "quoteLinePrice",
              entityType: "quote",
              entityId: quoteId,
              recordId: lineId,
              operation: "UPDATE",
              actorId: userId,
              diff: { unitPrice: { old: change.from, new: change.to } },
              metadata: { quoteLineId: lineId, editedAt }
            }
          ]);
        }
      } catch (err) {
        audited = false;
        logger.error("Failed to audit the unit price edit", {
          error: err,
          lineId
        });
      }
      if (!audited) {
        // An unaudited price change is not kept.
        try {
          if (row) {
            await write(
              {
                quantity: plan.price.quantity,
                unitPrice: Number(row.unitPrice),
                discountPercent: Number(row.discountPercent)
              },
              {
                priceSource: row.priceSource as "system" | "manual",
                priceTrace: (row.priceTrace as PriceTraceStep[] | null) ?? null,
                updatedBy: row.updatedBy ?? null,
                updatedAt: row.updatedAt ?? null
              }
            );
          } else {
            const removed = await deleteQuoteLinePrices(
              client,
              companyId,
              lineId
            );
            if (removed.error) throw removed.error;
          }
        } catch (err) {
          logger.error("Failed to revert an unaudited unit price", {
            error: err,
            lineId
          });
        }
        return fail("Failed to audit the price change", 400);
      }
    }
  }

  return { ok: true as const };
}
