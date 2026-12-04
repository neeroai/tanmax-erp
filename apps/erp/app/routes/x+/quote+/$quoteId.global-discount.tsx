// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";

/** Sets the quote's global discount (COT-B18); the service checks the rest. */
export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "sales.quotes": "Edit" });
  const { quoteId } = params;
  if (!quoteId) throw new Response("Not found", { status: 404 });

  const raw = (await request.formData()).get("descuentoGlobalPct");
  const value = typeof raw === "string" && raw.trim() ? Number(raw) : 0;
  if (!(value >= 0 && value <= 100)) {
    return data(
      { ok: false as const, error: "The discount goes from 0 to 100" },
      { status: 400 }
    );
  }
  const result = await api.sales.setQuoteGlobalDiscount({
    quoteId,
    descuentoGlobalPct: value
  });
  return result.error
    ? data({ ok: false as const, error: result.error.message }, { status: 400 })
    : { ok: true as const };
}
