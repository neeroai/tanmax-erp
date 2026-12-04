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

/**
 * Releases an approved order to SAE. Money operation: the service function
 * asks for the Full level of the orders page; the database refuses the rest.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "Full" });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const result = await api.sales.releaseSalesOrderToSae({
    salesOrderId: orderId
  });
  if (result.error) {
    return data(orderFailure(result.error.message), { status: 409 });
  }
  return data<OrderActionResult>({ ok: true });
}
