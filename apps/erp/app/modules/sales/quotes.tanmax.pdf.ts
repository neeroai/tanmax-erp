// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { round } from "@carbon/utils";
import { computeTotales, readOpcional } from "./quotes.tanmax.totales";

export const QUOTE_IVA_PCT = 16;

export type PdfLineInput = {
  id: string | null;
  itemReadableId: string | null;
  description: string | null;
  quantity: number[] | null;
  unitOfMeasureCode: string | null;
  customFields?: unknown;
};

export type PdfPriceInput = {
  quoteLineId: string;
  quantity: number;
  unitPrice: number;
  /** A fraction 0..1, as quoteLinePrice stores it. */
  discountPercent: number;
};

/** A price that is null is unknown: shown as a dash, never as 0 (COT-V6). */
export type QuotePdfRow = {
  cantidad: number;
  unidad: string;
  clave: string;
  descripcion: string;
  pu: number | null;
  descPct: number | null;
  puDesc: number | null;
  importe: number | null;
  /** Outside the totals until the client takes it (COT-B17). */
  opcional: boolean;
};

export type QuotePdfRows = {
  rows: QuotePdfRow[];
  /** Before any discount; `lista` says the same (COT-B18). */
  subtotal: number;
  descuento: number;
  lista: number;
  descPartidas: number;
  descGlobal: number;
  /** Net of both discounts: what IVA is charged on. */
  neto: number;
  opcionales: number;
  iva: number;
  total: number;
  /** At least one line has no price: the totals are partial. */
  incompleta: boolean;
};

/** The seven columns and the totals of Tanmax's quote, from Carbon's lines and prices. */
export function buildQuotePdfRows(
  lines: PdfLineInput[],
  prices: PdfPriceInput[],
  descuentoGlobalPct = 0
): QuotePdfRows {
  const priceOf = (line: PdfLineInput) =>
    prices.find(
      (p) =>
        p.quoteLineId === line.id && p.quantity === (line.quantity?.[0] ?? 0)
    );
  // One engine for screen, list and PDF: they never differ by a cent (COT-D3).
  const totales = computeTotales(
    lines.map((line) => {
      const price = priceOf(line);
      return {
        cantidad: line.quantity?.[0] ?? 0,
        unitPrice: price ? price.unitPrice : null,
        descuentoPct: round((price?.discountPercent ?? 0) * 100, 3),
        opcional: readOpcional(line.customFields)
      };
    }),
    descuentoGlobalPct
  );

  const rows = lines.map((line, index): QuotePdfRow => {
    const cantidad = line.quantity?.[0] ?? 0;
    const base = {
      opcional: readOpcional(line.customFields),
      cantidad,
      unidad: line.unitOfMeasureCode ?? "",
      clave: line.itemReadableId ?? "",
      descripcion: line.description ?? ""
    };
    const price = priceOf(line);
    if (!price) {
      return { ...base, pu: null, descPct: null, puDesc: null, importe: null };
    }
    const factor = 1 - price.discountPercent;
    return {
      ...base,
      pu: price.unitPrice,
      descPct: round(price.discountPercent * 100, 2),
      puDesc: round(price.unitPrice * factor, 2),
      importe: totales.lines[index]?.importe ?? null
    };
  });

  return {
    rows,
    subtotal: totales.lista,
    descuento: round(totales.descPartidas + totales.descGlobal, 2),
    lista: totales.lista,
    descPartidas: totales.descPartidas,
    descGlobal: totales.descGlobal,
    neto: totales.subtotal,
    iva: totales.iva,
    total: totales.total,
    opcionales: totales.opcionales,
    incompleta: totales.incompleto
  };
}
