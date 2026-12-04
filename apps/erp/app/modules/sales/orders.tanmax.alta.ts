// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { z } from "zod";
import { zfd } from "zod-form-data";
import { orderMoney } from "./orders.tanmax.edicion";
import { ORDER_TYPES, type OrderCreation } from "./orders.tanmax.reglas";
import { salesConfirmValidator } from "./sales.models";

// The fields every new order asks for, as the forms post them: an empty date or
// base order is absent, not an invalid value.
const orderFields = {
  proyecto: z.string().trim().min(1, "The project is required").max(200),
  closeDate: z.iso.date("The close date is required"),
  deliveryDate: zfd.text(z.iso.date().optional()),
  tipo: z.enum(ORDER_TYPES),
  baseOrderId: zfd.text(z.string().optional())
};

const needsBaseOrder = (order: { tipo: string; baseOrderId?: string }) =>
  order.tipo !== "produccion" || !!order.baseOrderId;
const needsBaseOrderIssue = {
  message: "A production order names its base order",
  path: ["baseOrderId"]
};

/** The quote's Won drawer: the confirm step's fields plus the order's own. */
export const quoteConvertValidator = salesConfirmValidator
  .safeExtend(orderFields)
  .refine(needsBaseOrder, needsBaseOrderIssue);

/** The direct order form: the order's own fields and the customer. */
export const directOrderValidator = z
  .object({
    customerId: z.string().min(1, "Customer is required"),
    ...orderFields
  })
  .refine(needsBaseOrder, needsBaseOrderIssue);

/** What the service takes: a base order only travels with a production order. */
export function orderFromForm(form: {
  proyecto: string;
  closeDate: string;
  deliveryDate?: string;
  tipo: OrderCreation["tipo"];
  baseOrderId?: string;
}): OrderCreation {
  return {
    proyecto: form.proyecto,
    closeDate: form.closeDate,
    deliveryDate: form.deliveryDate ?? null,
    tipo: form.tipo,
    baseOrderId: form.tipo === "produccion" ? (form.baseOrderId ?? null) : null
  };
}

export type DirectRow = { key: string; itemId: string; quantity: number };

/** The rows that name a product and ask for some of it. */
export function directItems(rows: readonly DirectRow[]) {
  return rows
    .filter((row) => row.itemId && row.quantity > 0)
    .map(({ itemId, quantity }) => ({ itemId, quantity }));
}

/** The order's totals at the catalogue's prices; an unknown price adds nothing. */
export function directMoney(
  rows: readonly DirectRow[],
  prices: Readonly<Record<string, number>>
) {
  return orderMoney(
    directItems(rows).map(({ itemId, quantity }) => ({
      saleQuantity: quantity,
      unitPrice: prices[itemId] ?? null,
      customFields: null
    }))
  );
}
