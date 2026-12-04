// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import { quoteRefusalCode } from "~/modules/sales/quotes.tanmax.seguimiento";

const decisionForm = z.object({
  decision: z.enum(["Approved", "Rejected"]),
  notes: z.string().trim().max(2000).optional()
});

/** The approver decides a discard request (COT-E3); the service checks who. */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "sales.quotes": "View" });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const parsed = decisionForm.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return data(
      { ok: false as const, code: "QUOTE_DISCARD_NEEDS_REASON" as const },
      400
    );
  }
  const result = await api.sales.decideQuoteDiscard({
    quoteId,
    decision: parsed.data.decision,
    notes: parsed.data.notes || undefined
  });
  return result.error
    ? data(
        { ok: false as const, code: quoteRefusalCode(result.error.message) },
        409
      )
    : data({ ok: true as const });
}
