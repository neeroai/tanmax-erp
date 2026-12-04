// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { copyQuoteValidator } from "~/modules/sales/quotes.tanmax.copia";
import { copyQuote } from "~/modules/sales/sales.service";
import { getDatabaseClient } from "~/services/database.server";

/** The same quote for another customer, without measuring again (COT-B16). */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, userId } = await authorize(request, {
    "sales.quotes": "Create"
  });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const validation = await validator(copyQuoteValidator).validate(
    await request.formData()
  );
  if (validation.error) {
    return data(
      { success: false as const, message: "Customer is required" },
      { status: 400 }
    );
  }
  const copy = await copyQuote(
    await getCarbonServiceRole(),
    getDatabaseClient(),
    {
      sourceId: quoteId,
      targetId: "",
      companyId,
      userId,
      customer: validation.data
    }
  );
  if (copy.error || !copy.data?.newQuoteId) {
    return data(
      { success: false as const, message: "Failed to copy the quote" },
      { status: 400 }
    );
  }
  return { success: true as const, newQuoteId: copy.data.newQuoteId };
}
