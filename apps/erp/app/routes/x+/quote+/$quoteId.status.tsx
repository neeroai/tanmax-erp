// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import { canTransition } from "~/modules/sales/quotes.tanmax.estados";
import { quoteStatusType } from "~/modules/sales/sales.models";
import { getQuote } from "~/modules/sales/sales.service";
import { path, requestReferrer } from "~/utils/path";

export async function action(args: ActionFunctionArgs) {
  const input = await validator(
    z.object({
      status: z.enum(quoteStatusType),
      reason: z.string().optional(),
      format: z.enum(["json"]).optional()
    })
  ).request(args, { params: ["quoteId"] });
  if ("invalid" in input) return input.invalid;
  const { quoteId } = input.params;

  const { api, client } = await authorize(args.request);
  const current = await getQuote(client, quoteId);
  if (current.error || !current.data) {
    return data({ error: "Failed to load quote" }, { status: 400 });
  }
  const from = current.data.status ?? "";
  if (!canTransition(from, input.data.status)) {
    return data(
      {
        error: `Cannot change quote status from ${from} to ${input.data.status}`
      },
      { status: 400 }
    );
  }
  const result = await api.sales.setQuoteStatus({
    quoteId,
    status: input.data.status,
    reason: input.data.reason
  });
  // The discard dialog asks for the outcome itself, one quote at a time.
  if (input.data.format === "json") {
    return result.error
      ? data(
          { ok: false as const, error: result.error.message },
          { status: 400 }
        )
      : data({ ok: true as const });
  }
  return respond(args.request, result).redirect(
    requestReferrer(args.request) ?? path.to.quote(quoteId),
    { message: "Updated quote status" }
  );
}
