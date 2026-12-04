// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { round } from "@carbon/utils";
import { IVA_RATE } from "./quotes.tanmax";

// Port of computeProductQuote (lib/contextos/catalogo/pricing/engine.ts) in the
// production admin. The net price is carried unrounded; each importe is rounded
// once, and the subtotal is rounded once over the exact sum (not the sum of
// rounded importes).
const DECIMALS = 2;

export type TotalesLineInput = {
  cantidad: number;
  /** null = unknown price. It is never 0 (ADR-0004, COT-V6). */
  unitPrice: number | null;
  /** 0..100 */
  descuentoPct: number;
  /** Shown with its importe, but outside the totals (COT-B17). */
  opcional?: boolean;
};

export type TotalesLine = {
  /** null when the unit price is unknown. */
  importe: number | null;
};

export type Totales = {
  lines: TotalesLine[];
  /** Precio de lista: before any discount (COT-B18). */
  lista: number;
  descPartidas: number;
  descGlobal: number;
  subtotal: number;
  /** Money taken off by the line and global discounts, on priced lines. */
  descuento: number;
  /** The same discount as a 0..100 share of the gross amount. */
  descuentoPct: number;
  iva: number;
  total: number;
  /** What the optional partidas would add to the subtotal. */
  opcionales: number;
  /** True when a counted line has no price: the totals leave it out. */
  incompleto: boolean;
};

/** The quote's global discount, 0..100; anything else is none (COT-B18). */
export function readGlobalDiscount(customFields: unknown): number {
  const value = (customFields as { descuentoGlobalPct?: unknown } | null)
    ?.descuentoGlobalPct;
  return typeof value === "number" && value >= 0 && value <= 100 ? value : 0;
}

/** A partida the totals leave out until it is included (COT-B17). */
export function readOpcional(customFields: unknown): boolean {
  return (customFields as { opcional?: unknown } | null)?.opcional === true;
}

export function computeTotales(
  lines: TotalesLineInput[],
  descuentoGlobalPct = 0
): Totales {
  let incompleto = false;
  let exactNeto = 0;
  let exactBruto = 0;
  let exactOpcional = 0;

  const out = lines.map((line): TotalesLine => {
    if (line.unitPrice === null) {
      if (!line.opcional) incompleto = true;
      return { importe: null };
    }
    const neto = line.unitPrice * (1 - line.descuentoPct / 100);
    if (line.opcional) {
      exactOpcional += neto * line.cantidad;
    } else {
      exactNeto += neto * line.cantidad;
      exactBruto += line.unitPrice * line.cantidad;
    }
    return { importe: round(neto * line.cantidad, DECIMALS) };
  });

  const factor = 1 - descuentoGlobalPct / 100;
  const exactSubtotal = exactNeto * factor;
  const subtotal = round(exactSubtotal, DECIMALS);
  const iva = round(subtotal * IVA_RATE, DECIMALS);
  // Each step is the difference of two rounded amounts, so the column adds up.
  const lista = round(exactBruto, DECIMALS);
  const netoPartidas = round(exactNeto, DECIMALS);
  return {
    lines: out,
    lista,
    descPartidas: round(lista - netoPartidas, DECIMALS),
    descGlobal: round(netoPartidas - subtotal, DECIMALS),
    subtotal,
    descuento: round(exactBruto - exactSubtotal, DECIMALS),
    descuentoPct:
      exactBruto > 0
        ? round(((exactBruto - exactSubtotal) / exactBruto) * 100, DECIMALS)
        : 0,
    iva,
    total: round(subtotal + iva, DECIMALS),
    opcionales: round(exactOpcional * factor, DECIMALS),
    incompleto
  };
}

/** Both discounts as one, so the order line keeps list price and real discount. */
export function composeDiscount(linePct: number, globalPct: number): number {
  return round(100 - (100 - linePct) * (1 - globalPct / 100), 6);
}

/** Price rows net of the global discount too: what the customer really pays. */
export function withGlobalDiscount<
  P extends {
    netUnitPrice?: number | null;
    convertedNetUnitPrice?: number | null;
    discountPercent: number;
  }
>(prices: readonly P[], globalPct: number): P[] {
  const factor = 1 - globalPct / 100;
  return prices.map((price) => ({
    ...price,
    netUnitPrice:
      price.netUnitPrice == null
        ? price.netUnitPrice
        : price.netUnitPrice * factor,
    convertedNetUnitPrice:
      price.convertedNetUnitPrice == null
        ? price.convertedNetUnitPrice
        : price.convertedNetUnitPrice * factor,
    discountPercent:
      composeDiscount(price.discountPercent * 100, globalPct) / 100
  }));
}
