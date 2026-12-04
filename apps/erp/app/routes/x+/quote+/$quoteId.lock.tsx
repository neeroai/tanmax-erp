// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { claimQuoteEdit } from "~/modules/sales/sales.service";
import { getDatabaseClient } from "~/services/database.server";

/** The open quote takes or renews its 5-minute lock and learns who holds it. */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, userId } = await authorize(request, {
    "sales.quotes": "Edit"
  });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const holder = await claimQuoteEdit(getDatabaseClient(), {
    companyId,
    quoteId,
    userId
  });
  return { holder, mine: holder === userId };
}
