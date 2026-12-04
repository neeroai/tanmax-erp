// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import {
  saeOrderMappingValidator,
  visitFailure
} from "~/modules/service/service.visits";

/** The operation rechecks both the role and the caller's access to the order. */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, {
    "settings.integrations": "Edit",
    "sales.salesOrders": "View"
  });
  const orderId = params.orderId;
  if (!orderId) throw new Response("Not found", { status: 404 });
  const parsed = saeOrderMappingValidator.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success)
    return visitFailure(parsed.error.issues[0]?.message ?? "");
  const result = await api.service.reconcileSaeOrder({
    orderId,
    folio: parsed.data.folio,
    verified: true
  });
  if (result.error) {
    return visitFailure(
      result.error.category === "rule"
        ? "VISIT_SAE_MAPPING"
        : result.error.message
    );
  }
  return { ok: true as const };
}
