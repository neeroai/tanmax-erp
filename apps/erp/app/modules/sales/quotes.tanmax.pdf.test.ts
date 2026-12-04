// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { buildQuotePdfRows } from "./quotes.tanmax.pdf";

const line = (id: string, quantity: number) => ({
  id,
  itemReadableId: `K-${id}`,
  description: `Persiana ${id}`,
  quantity: [quantity],
  unitOfMeasureCode: "EA"
});

describe("buildQuotePdfRows", () => {
  it("prices a line: PU Desc, importe, subtotal, descuento, IVA 16% and total", () => {
    const out = buildQuotePdfRows(
      [line("a", 2)],
      [{ quoteLineId: "a", quantity: 2, unitPrice: 100, discountPercent: 0.1 }]
    );
    expect(out.rows[0]).toMatchObject({
      cantidad: 2,
      pu: 100,
      descPct: 10,
      puDesc: 90,
      importe: 180
    });
    expect(out.subtotal).toBe(200);
    expect(out.descuento).toBe(20);
    expect(out.iva).toBe(28.8);
    expect(out.total).toBe(208.8);
    expect(out.incompleta).toBe(false);
  });

  it("a line without a price is a dash, never zero, and the total is incomplete", () => {
    const out = buildQuotePdfRows(
      [line("a", 1), line("b", 3)],
      [{ quoteLineId: "a", quantity: 1, unitPrice: 50, discountPercent: 0 }]
    );
    expect(out.rows[1]).toMatchObject({
      pu: null,
      puDesc: null,
      importe: null
    });
    expect(out.incompleta).toBe(true);
    expect(out.subtotal).toBe(50);
    expect(out.total).toBe(58);
  });

  it("ignores a price row for another quantity break", () => {
    const out = buildQuotePdfRows(
      [line("a", 1)],
      [{ quoteLineId: "a", quantity: 5, unitPrice: 50, discountPercent: 0 }]
    );
    expect(out.rows[0].importe).toBeNull();
    expect(out.incompleta).toBe(true);
  });

  it("rounds the importe from the unrounded unit price", () => {
    const out = buildQuotePdfRows(
      [line("a", 3)],
      [{ quoteLineId: "a", quantity: 3, unitPrice: 10.333, discountPercent: 0 }]
    );
    expect(out.rows[0].importe).toBe(31);
  });
});
