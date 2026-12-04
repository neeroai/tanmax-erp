// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost, error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { redirect } from "@carbon/utils";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { revisionRefusal } from "~/modules/sales/quotes.tanmax.revisiones";
import {
  deleteQuote,
  getQuoteRevisionState
} from "~/modules/sales/sales.service";
import { path } from "~/utils/path";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { client, companyId } = await authorize(request, {
    "sales.quotes": "Full"
  });

  const { quoteId } = params;
  if (!quoteId) throw new Error("Could not find quoteId");

  // Only a Draft is deleted, a revision included (COT-D7).
  const state = await getQuoteRevisionState(client, companyId, quoteId);
  const refusal = state.data ? revisionRefusal("delete", state.data) : null;
  if (state.error || refusal) {
    return data(path.to.quotes, {
      ...(await flash(
        request,
        error(state.error, refusal ?? "Failed to delete the quote")
      )),
      status: 400
    });
  }

  const quoteDelete = await deleteQuote(client, quoteId);

  if (quoteDelete.error) {
    return data(
      path.to.quotes,
      await flash(
        request,
        error(quoteDelete.error, "Failed to delete the quote")
      )
    );
  }

  throw redirect(path.to.quotes);
}
