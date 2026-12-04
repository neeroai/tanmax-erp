// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { lineEditRefusal } from "~/modules/sales/quotes.tanmax.campos";
import {
  claimQuoteEdit,
  getQuoteRevisionState,
  QUOTE_BEING_EDITED,
  updateQuoteLineOrder
} from "~/modules/sales/sales.service";
import { parseSortOrderUpdates } from "~/modules/shared/sort-order";
import { getDatabaseClient } from "~/services/database.server";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId, userId } = await authorize(request, {
    "sales.quotes": "Edit"
  });

  if (!params.quoteId) throw new Error("Could not find quoteId");

  const updates = parseSortOrderUpdates(await request.formData());
  if (!updates) {
    return data(
      { success: false },
      await flash(request, error(null, "Failed to receive a new sort order"))
    );
  }

  // Only a quote in review that nobody else is editing is reordered (COT-B19).
  const [state, holder] = await Promise.all([
    getQuoteRevisionState(client, companyId, params.quoteId),
    claimQuoteEdit(getDatabaseClient(), {
      companyId,
      quoteId: params.quoteId,
      userId
    })
  ]);
  const refusal = state.error
    ? "Failed to load quote"
    : (lineEditRefusal(state.data) ??
      (holder !== null && holder !== userId ? QUOTE_BEING_EDITED : null));
  if (refusal) {
    return data({ success: false }, await flash(request, error(null, refusal)));
  }

  try {
    await updateQuoteLineOrder(
      getDatabaseClient(),
      companyId,
      userId,
      params.quoteId,
      updates
    );
  } catch (err) {
    return data(
      { success: false },
      await flash(request, error(err, "Failed to update sort order"))
    );
  }

  return { success: true };
}
