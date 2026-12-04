// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getLogger } from "@carbon/logger";
import type {
  ActionFunctionArgs,
  LoaderFunctionArgs,
  ShouldRevalidateFunction
} from "react-router";
import { data } from "react-router";

const logger = getLogger("erp", "quoteid-lineid-price-trace");

// Today's calculation is expensive (a cost rollup and a price resolution per
// quantity); the pricing grid loads it when it needs it rather than after
// every action on the page.
export const shouldRevalidate: ShouldRevalidateFunction = () => false;

export async function loader({ request, params }: LoaderFunctionArgs) {
  // Read-only: explains the stored prices, writes nothing.
  const { companyId, api } = await authorize(request, {
    "sales.quotes": "View"
  });

  const { quoteId, lineId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");
  if (!lineId) throw new Error("Could not find lineId");

  const traces = await api.sales.getQuoteLinePriceTraces({
    quoteId,
    quoteLineId: lineId
  });
  if (traces.error) {
    logger.error("Failed to load quote line price traces", {
      companyId,
      quoteId,
      lineId,
      error: traces.error
    });
    return data(
      { traces: [], error: "Failed to load pricing trace" },
      { status: 500 }
    );
  }
  if (!traces.data) throw new Response(null, { status: 404 });

  return data({ traces: traces.data, error: null });
}

// Tanmax: repricing from rules is closed; prices are edited in the partidas
// table (COT-V7). The loader above stays: it only reads.
export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  await authorize(request, { "sales.quotes": "Edit" });
  return data(
    { data: null, error: "Prices are edited in the line items table" },
    { status: 403 }
  );
}
