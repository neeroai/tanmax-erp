// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import {
  followUpValidator,
  quoteRefusalCode
} from "~/modules/sales/quotes.tanmax.seguimiento";

/** Records a follow-up: was it received, doubts, expected close date (COT-E8). */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "sales.quotes": "Edit" });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const parsed = followUpValidator.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return data({ ok: false as const, code: "FOLLOW_UP_EMPTY" as const }, 400);
  }
  const result = await api.sales.registerQuoteFollowUp({
    quoteId,
    followUp: parsed.data
  });
  return result.error
    ? data(
        { ok: false as const, code: quoteRefusalCode(result.error.message) },
        409
      )
    : data({ ok: true as const });
}
