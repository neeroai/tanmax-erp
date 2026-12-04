// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { round } from "@carbon/utils";
import type { itemType, methodType } from "../shared/shared.models";

// quoteLine.quantity is NUMERIC(20,2)[]; quoteLinePrice.discountPercent is a
// NUMERIC(10,5) fraction 0..1. Tanmax uses only quantity[0].
const QUANTITY_DECIMALS = 2;
const DISCOUNT_DECIMALS = 5;
// quoteLinePrice.unitPrice is NUMERIC(20,5).
const PRICE_DECIMALS = 5;

export type PartidaPrice = {
  quantity: number;
  unitPrice: number;
  discountPercent: number;
};

export type PartidaEdit = {
  cantidad?: number;
  /** 0..100, as typed by the user. */
  descuentoPct?: number;
  /** Manual unit price, > 0. Audited by the caller when `unitPriceChange` comes back. */
  unitPrice?: number;
};

export type PartidaPlan =
  | {
      ok: true;
      quantity: number[];
      price: PartidaPrice | null;
      /** Only present when the edit changed the unit price. */
      unitPriceChange?: { from: number | null; to: number };
    }
  | { ok: false; reason: string };

/**
 * Plans the writes for one partida edit. Without a price row `price` is null:
 * an unknown price is never invented and never written as 0 (COT-V6).
 */
export function planPartidaEdit(input: {
  quantity: number[];
  price: PartidaPrice | null;
  edit: PartidaEdit;
}): PartidaPlan {
  const { price, edit } = input;

  let cantidad = input.quantity[0];
  if (edit.cantidad !== undefined) {
    if (!Number.isFinite(edit.cantidad)) {
      return { ok: false, reason: "Cantidad must be a number" };
    }
    cantidad = round(edit.cantidad, QUANTITY_DECIMALS);
  }
  if (cantidad === undefined || !(cantidad > 0)) {
    return { ok: false, reason: "Cantidad must be greater than 0" };
  }

  let discountPercent = price?.discountPercent ?? 0;
  if (edit.descuentoPct !== undefined) {
    const pct = edit.descuentoPct;
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      return { ok: false, reason: "Descuento must be between 0 and 100" };
    }
    discountPercent = round(pct / 100, DISCOUNT_DECIMALS);
  }

  let unitPrice = price?.unitPrice;
  let unitPriceChange: { from: number | null; to: number } | undefined;
  if (edit.unitPrice !== undefined) {
    if (!Number.isFinite(edit.unitPrice)) {
      return { ok: false, reason: "Precio must be a number" };
    }
    const next = round(edit.unitPrice, PRICE_DECIMALS);
    if (!(next > 0)) {
      return { ok: false, reason: "Precio must be greater than 0" };
    }
    if (next !== price?.unitPrice) {
      unitPriceChange = { from: price?.unitPrice ?? null, to: next };
    }
    unitPrice = next;
  }

  return {
    ok: true,
    quantity: [cantidad],
    price:
      unitPrice === undefined
        ? null
        : { quantity: cantidad, unitPrice, discountPercent },
    ...(unitPriceChange ? { unitPriceChange } : {})
  };
}

const OVERRIDE_STEPS = ["Override", "Type Override", "All Override"];

/**
 * Whether a new line's price is known. An item with no sale price and no
 * customer, type or all-customers override has an unknown price: the line gets
 * no price row, never a 0 one (ADR-0004, COT-V6).
 */
export function hasKnownSalePrice(input: {
  unitSalePrice: number | null | undefined;
  trace: { step: string }[];
}): boolean {
  if (input.unitSalePrice !== null && input.unitSalePrice !== undefined) {
    return true;
  }
  return input.trace.some((s) => OVERRIDE_STEPS.includes(s.step));
}

/** A unit price edit is always audited (COT-V7): with the audit log off it is refused. */
export function auditRefusal(input: {
  unitPriceEdited: boolean;
  auditLogEnabled: boolean;
}): string | null {
  return input.unitPriceEdited && !input.auditLogEnabled
    ? "Price edits need the audit log on"
    : null;
}

/**
 * Whether a cost-based line (Purchase to Order supplier price, Make to Order
 * rollup) has a real price. A base of 0 is the fallback for "nothing found",
 * not a price: with no override the line gets no price row (COT-V6).
 */
export function hasKnownCostPrice(input: {
  basePrice: number | null | undefined;
  trace: { step: string }[];
}): boolean {
  if (typeof input.basePrice === "number" && input.basePrice > 0) return true;
  return input.trace.some((s) => OVERRIDE_STEPS.includes(s.step));
}

export type NewPartidaItem = {
  name: string | null;
  type: string | null;
  defaultMethodType: string | null;
  unitOfMeasureCode: string | null;
  taxable: boolean | null;
};

/** What «+ Agregar producto» posts to createQuoteLine for an item: quantity [1] and the item's defaults. */
export function newPartidaDefaults(input: {
  quoteId: string;
  userId: string;
  itemId: string;
  item: NewPartidaItem;
  tax: { taxPercent: number; taxCodeId: string | undefined };
}) {
  const { item, tax } = input;
  const taxable = item.taxable !== false;
  return {
    quoteId: input.quoteId,
    itemId: input.itemId,
    itemType: (item.type ?? undefined) as (typeof itemType)[number] | undefined,
    estimatorId: input.userId,
    description: item.name || input.itemId,
    methodType: (item.defaultMethodType ??
      "Make to Order") as (typeof methodType)[number],
    // A service is always sold in "EA".
    unitOfMeasureCode:
      item.type === "Service" ? "EA" : item.unitOfMeasureCode || "EA",
    status: "Not Started" as const,
    quantity: [1],
    taxPercent: taxable ? tax.taxPercent : 0,
    taxCodeId: taxable ? tax.taxCodeId : undefined
  };
}
