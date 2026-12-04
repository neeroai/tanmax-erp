// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import {
  type OrderActionResult,
  orderFailure
} from "~/modules/sales/orders.tanmax.historial";

/** Files a cancellation request; the order changes only when an approver accepts it. */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "Edit" });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const form = await request.formData();
  const reason = String(form.get("reason") ?? "").trim();
  if (!reason) {
    return data(orderFailure("CANCELLATION_NEEDS_REASON: reason", "notes"), {
      status: 400
    });
  }
  const result = await api.sales.requestSalesOrderApproval({
    salesOrderId: orderId,
    approval: "Cancellation",
    notes: reason
  });
  if (result.error) {
    return data(orderFailure(result.error.message), { status: 409 });
  }
  return data<OrderActionResult>({ ok: true });
}
