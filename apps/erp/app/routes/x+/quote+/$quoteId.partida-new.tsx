// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getLogger } from "@carbon/logger";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data } from "react-router";
import {
  PRECIO_MINIMO_COTIZABLE,
  quotableRefusal,
  withManualOrigen
} from "~/modules/sales/quotes.tanmax.campos";
import { EDITABLE_STATUSES } from "~/modules/sales/quotes.tanmax.estados";
import { newPartidaDefaults } from "~/modules/sales/quotes.tanmax.partidas";
import { revisionRefusal } from "~/modules/sales/quotes.tanmax.revisiones";
import {
  getItemQuotability,
  getQuote,
  getQuotableItemIds,
  getQuoteRevisionState
} from "~/modules/sales/sales.service";

const logger = getLogger("erp", "quoteid-partida-new");

const fail = (error: string, status: number) =>
  data({ ok: false as const, error }, { status });

/** The items the picker may offer: list price above the minimum (COT-B11); inactive ones are filtered by the picker. */
export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.quotes": "View"
  });
  const ids = await getQuotableItemIds(
    client,
    companyId,
    PRECIO_MINIMO_COTIZABLE
  );
  if (ids.error) {
    logger.error("Failed to load quotable items", { error: ids.error });
    return data({ quotable: [] as string[] }, { status: 500 });
  }
  return { quotable: ids.data };
}

/**
 * «+ Agregar producto»: creates one line with Carbon's createQuoteLine (quantity
 * [1] and the item's defaults) and stays on the page. The line gets a price row
 * only when the item has a price (priceNewQuoteLine, COT-V6).
 */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);

  const { api, client, companyId, userId } = await authorize(request, {
    "sales.quotes": "Create"
  });

  const { quoteId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");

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

  const formData = await request.formData();
  const itemId = String(formData.get("itemId") ?? "");
  if (!itemId) return fail("Item is required", 400);

  const item = await client
    .from("item")
    .select("name, type, defaultMethodType, unitOfMeasureCode, taxable")
    .eq("id", itemId)
    .eq("companyId", companyId)
    .single();
  if (item.error || !item.data) {
    logger.error("Failed to load item", { error: item.error, itemId });
    return fail("Failed to load item", 400);
  }

  // Only an active item above the minimum price is quotable (COT-B11).
  const quotability = await getItemQuotability(client, companyId, itemId);
  if (quotability.error) {
    logger.error("Failed to load item price", {
      error: quotability.error,
      itemId
    });
    return fail("Failed to load item", 400);
  }
  const notQuotable = quotableRefusal(quotability.data);
  if (notQuotable) return fail(notQuotable, 400);

  const taxPercent = Number(formData.get("taxPercent") ?? 0);
  const taxCodeId = String(formData.get("taxCodeId") ?? "") || undefined;

  const result = await api.sales.createQuoteLine({
    ...newPartidaDefaults({
      quoteId,
      userId,
      itemId,
      item: item.data,
      tax: {
        taxPercent: Number.isFinite(taxPercent) ? taxPercent : 0,
        taxCodeId
      }
    }),
    // A line the plan did not bring is a manual partida (COT-B2).
    customFields: withManualOrigen({}),
    acknowledged: formData.get("acknowledged") === "true"
  });
  if (!result.data) {
    logger.error("Failed to create quote line", { error: result.error });
    return fail("Failed to add the product", 400);
  }
  if ("violations" in result.data) {
    return fail("The product cannot be added to this quote", 400);
  }
  return {
    ok: true as const,
    quoteLineId: result.data.quoteLineId,
    warning: result.data.warning ?? null
  };
}
