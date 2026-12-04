// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import {
  type OrderActionResult,
  orderFailure
} from "~/modules/sales/orders.tanmax.historial";
import { ORDER_APPROVALS } from "~/modules/sales/orders.tanmax.reglas";

const decision = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("downPayment"),
    downPaymentId: z.string().min(1),
    status: z.enum(["Validated", "Rejected"]),
    notes: z.string().trim().max(2000).optional()
  }),
  z.object({
    intent: z.literal("approval"),
    approval: z.enum(ORDER_APPROVALS),
    decision: z.enum(["Approved", "Rejected"]),
    notes: z.string().trim().max(2000).optional()
  })
]);

/**
 * An approver's decision: validate or reject a down payment, or authorize,
 * reject or accept the cancellation of a step. The service checks the approver.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "View" });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const parsed = decision.safeParse(
    Object.fromEntries(await request.formData())
  );
  if (!parsed.success) {
    return data(orderFailure(null, "notes"), { status: 400 });
  }
  const input = parsed.data;
  const notes = input.notes || undefined;

  const result =
    input.intent === "downPayment"
      ? await api.sales.decideSalesOrderDownPayment({
          salesOrderId: orderId,
          downPaymentId: input.downPaymentId,
          status: input.status,
          notes
        })
      : await api.sales.decideSalesOrderApproval({
          salesOrderId: orderId,
          approval: input.approval,
          decision: input.decision,
          notes
        });
  if (result.error) {
    return data(orderFailure(result.error.message), { status: 409 });
  }
  return data<OrderActionResult>({ ok: true });
}
