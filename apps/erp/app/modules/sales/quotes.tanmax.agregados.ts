// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { round } from "@carbon/utils";
import { computeTotales, readOpcional } from "./quotes.tanmax.totales";

/**
 * A quote's total with IVA from its lines and prices, through the same
 * engine as the detail screen (computeTotales), so the list, the Board and the
 * detail never differ by a cent. A line without a price row is incompleto.
 */
export function quoteTotalsFromRows(
  lines: {
    id: string;
    quantity: number[] | null;
    customFields?: unknown;
  }[],
  prices: {
    quoteLineId: string;
    unitPrice: number | string | null;
    discountPercent: number | null;
  }[],
  descuentoGlobalPct = 0
): { total: number; incompleto: boolean } {
  const { total, incompleto } = quoteFigures(lines, prices, descuentoGlobalPct);
  return { total, incompleto };
}

/** The same, with the discount the revision panel compares (COT-D15). */
export function quoteFigures(
  lines: Parameters<typeof quoteTotalsFromRows>[0],
  prices: Parameters<typeof quoteTotalsFromRows>[1],
  descuentoGlobalPct = 0
): { total: number; incompleto: boolean; descuentoPct: number } {
  const priceByLine = new Map<
    string,
    { unitPrice: number | string | null; discountPercent: number | null }
  >();
  for (const price of prices) {
    if (!priceByLine.has(price.quoteLineId))
      priceByLine.set(price.quoteLineId, price);
  }
  const { total, incompleto, descuentoPct } = computeTotales(
    lines.map((line) => {
      const price = priceByLine.get(line.id);
      return {
        cantidad: line.quantity?.[0] ?? 0,
        unitPrice:
          price && price.unitPrice !== null ? Number(price.unitPrice) : null,
        // Same as the detail: the stored fraction as a 0..100 percentage.
        descuentoPct: round((price?.discountPercent ?? 0) * 100, 3),
        opcional: readOpcional(line.customFields)
      };
    }),
    descuentoGlobalPct
  );
  return { total, incompleto, descuentoPct };
}
