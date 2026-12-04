// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Pedidos: what a line costs and what an edit leaves (PED-F1, F3). The stored
// unitPrice is always the net price; the list price and the discount stay in the
// line's custom fields.

import { round } from "@carbon/utils";
import { orderTotals } from "./orders.tanmax";

/** The states whose lines can change (PED-F1). */
export const EDITABLE_ORDER_STATUSES: readonly string[] = [
  "Draft",
  "Confirmed",
  "Measuring",
  "Measured"
];

export const MAX_KIT_ITEMS = 8;

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const asNumber = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export type OrderLineMoney = {
  /** The list price; null when unknown, shown «—». */
  list: number | null;
  /** Discount in percent, 0-100. */
  discount: number;
  /** What is charged per unit; null when unknown. */
  net: number | null;
};

/**
 * A line's prices. A line written before this rule kept the list price in
 * unitPrice with its discount beside it; one with precioLista is net already.
 */
export function orderLineMoney(line: {
  unitPrice: number | null | undefined;
  customFields: unknown;
}): OrderLineMoney {
  const custom = asRecord(line.customFields);
  const stored = line.unitPrice ?? null;
  const discount = asNumber(custom.descuentoPct) ?? 0;
  const list = asNumber(custom.precioLista);
  if (list !== null) return { list, discount, net: stored };
  return {
    list: stored,
    discount,
    net: stored === null ? null : netPrice(stored, discount)
  };
}

export const netPrice = (list: number, discount: number) =>
  round(list * (1 - discount / 100), 2);

export type OrderEdit =
  | { operation: "setQuantity"; lineId: string; quantity: number }
  | { operation: "setDiscount"; lineId: string; discount: number }
  | { operation: "setItem"; lineId: string; itemId: string }
  | { operation: "add"; items: { itemId: string; quantity: number }[] }
  | { operation: "remove"; lineId: string }
  | { operation: "setDeliveryDate"; date: string | null };

/** Why an edit is refused before it reaches the order, or null. */
export function editRefusal(edit: OrderEdit): string | null {
  switch (edit.operation) {
    case "setQuantity":
      return edit.quantity > 0 ? null : "The quantity must be above zero";
    case "setDiscount":
      return edit.discount >= 0 && edit.discount <= 100
        ? null
        : "The discount goes from 0 to 100";
    case "add":
      if (edit.items.length < 1 || edit.items.length > MAX_KIT_ITEMS)
        return `Add from 1 to ${MAX_KIT_ITEMS} products`;
      return edit.items.every((item) => item.quantity > 0)
        ? null
        : "The quantity must be above zero";
    default:
      return null;
  }
}

/** The discount a line carries: the stored one, or the one its net implies. */
export function effectiveDiscount(money: OrderLineMoney): number {
  if (money.discount > 0 || !money.list || money.net === null)
    return money.discount;
  return round((1 - money.net / money.list) * 100, 4);
}

/**
 * What an order is worth: each line charges its net price times its quantity,
 * and the discount is what that leaves out of the list price.
 */
export function orderMoney(
  lines: readonly {
    salesOrderLineType?: string | null;
    saleQuantity?: number | null;
    unitPrice?: number | null;
    customFields?: unknown;
  }[]
) {
  const priced = lines
    .filter((line) => line.salesOrderLineType !== "Comment")
    .map((line) => ({
      quantity: line.saleQuantity ?? 0,
      money: orderLineMoney({
        unitPrice: line.unitPrice,
        customFields: line.customFields
      })
    }));
  const net = orderTotals(
    priced.map(({ quantity, money }) => ({
      cantidad: quantity,
      precio: money.net,
      desc: 0
    }))
  );
  const list = orderTotals(
    priced.map(({ quantity, money }) => ({
      cantidad: quantity,
      precio: money.list ?? money.net,
      desc: 0
    }))
  );
  return {
    ...net,
    descuento: list.subtotal
      ? round((1 - net.subtotal / list.subtotal) * 100, 2)
      : 0
  };
}
