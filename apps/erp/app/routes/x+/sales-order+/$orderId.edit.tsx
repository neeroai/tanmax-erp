// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import {
  editRefusal,
  type OrderEdit
} from "~/modules/sales/orders.tanmax.edicion";
import {
  type OrderActionResult,
  orderFailure
} from "~/modules/sales/orders.tanmax.historial";

const edit = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("setQuantity"),
    lineId: z.string().min(1),
    quantity: z.number()
  }),
  z.object({
    operation: z.literal("setDiscount"),
    lineId: z.string().min(1),
    discount: z.number()
  }),
  z.object({
    operation: z.literal("setItem"),
    lineId: z.string().min(1),
    itemId: z.string().min(1)
  }),
  z.object({
    operation: z.literal("add"),
    items: z.array(
      z.object({ itemId: z.string().min(1), quantity: z.number() })
    )
  }),
  z.object({ operation: z.literal("remove"), lineId: z.string().min(1) }),
  z.object({
    operation: z.literal("setDeliveryDate"),
    date: z.iso.date().nullable()
  })
]);

/** One edit of the lines or the delivery date, against the version the screen read. */
export async function action({ request, params }: ActionFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "Edit" });
  const { orderId } = params;
  if (!orderId) throw new Response("Not found", { status: 404 });

  const form = await request.formData();
  const version = Number(form.get("version"));
  let raw: unknown;
  try {
    raw = JSON.parse(String(form.get("edit") ?? ""));
  } catch {
    return data(orderFailure(null, "edit"), { status: 400 });
  }
  const parsed = edit.safeParse(raw);
  if (!parsed.success || !Number.isInteger(version) || version < 0) {
    return data(orderFailure(null, "edit"), { status: 400 });
  }
  const refusal = editRefusal(parsed.data as OrderEdit);
  if (refusal)
    return data(orderFailure(null, "edit", refusal), { status: 400 });

  const result = await api.sales.editSalesOrder({
    salesOrderId: orderId,
    version,
    edit: parsed.data
  });
  if (result.error) {
    return data(orderFailure(result.error.message), { status: 409 });
  }
  return data<OrderActionResult>({ ok: true });
}
