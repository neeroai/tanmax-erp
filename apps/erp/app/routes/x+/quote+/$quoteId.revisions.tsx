// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";
import { data } from "react-router";
import { getQuoteRevisionHistory } from "~/modules/sales/sales.service";

/** The revisions of the quote's folio, for the «rev. N» panel (COT-D15). */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.quotes": "View"
  });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const quote = await client
    .from("quote")
    .select("quoteId")
    .eq("id", quoteId)
    .eq("companyId", companyId)
    .single();
  if (quote.error) {
    return data(
      { revisions: null, error: "Failed to load quote" },
      { status: 404 }
    );
  }
  const history = await getQuoteRevisionHistory(
    client,
    companyId,
    quote.data.quoteId
  );
  return history.error
    ? data(
        { revisions: null, error: "Failed to load the revisions" },
        { status: 500 }
      )
    : { revisions: history.data, error: null };
}
