// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-B17, COT-B18: optional partidas and the global discount. Expected values
// come from the acceptance criterion of #688, worked out by hand.

import { describe, expect, it } from "vitest";
import { quoteTotalsFromRows } from "./quotes.tanmax.agregados";
import { buildQuotePdfRows } from "./quotes.tanmax.pdf";
import { computeTotales, readGlobalDiscount } from "./quotes.tanmax.totales";

const line = (
  cantidad: number,
  unitPrice: number | null,
  descuentoPct = 0,
  opcional = false
) => ({ cantidad, unitPrice, descuentoPct, opcional });

describe("optional partidas (COT-B17)", () => {
  it("add nothing to subtotal, IVA or total until included", () => {
    const out = computeTotales([line(2, 100), line(1, 50, 0, true)]);
    expect(out.subtotal).toBe(200);
    expect(out.iva).toBe(32);
    expect(out.total).toBe(232);
    expect(out.opcionales).toBe(50);
    expect(out.lines[1].importe).toBe(50);
    const included = computeTotales([line(2, 100), line(1, 50)]);
    expect(included.subtotal).toBe(250);
    expect(included.total).toBe(290);
    expect(included.opcionales).toBe(0);
  });

  it("an optional partida without a price does not make the total incomplete", () => {
    expect(
      computeTotales([line(2, 100), line(1, null, 0, true)]).incompleto
    ).toBe(false);
    expect(computeTotales([line(2, 100), line(1, null)]).incompleto).toBe(true);
  });
});

describe("global discount (COT-B18)", () => {
  it("comes off the net of the partidas, and IVA is on what is left", () => {
    // 1000 list, 10% per line -> 900, 5% global -> 855; IVA 136.80; total 991.80
    const out = computeTotales([line(10, 100, 10)], 5);
    expect(out.lista).toBe(1000);
    expect(out.descPartidas).toBe(100);
    expect(out.descGlobal).toBe(45);
    expect(out.subtotal).toBe(855);
    expect(out.iva).toBe(136.8);
    expect(out.total).toBe(991.8);
  });

  it("the column always adds up to the cent", () => {
    const out = computeTotales(
      [line(3, 33.335, 7.5), line(1.37, 19.99, 3)],
      3.33
    );
    const cents = (n: number) => Math.round(n * 100);
    expect(
      cents(out.lista) - cents(out.descPartidas) - cents(out.descGlobal)
    ).toBe(cents(out.subtotal));
    expect(cents(out.subtotal) + cents(out.iva)).toBe(cents(out.total));
  });

  it("also shrinks what the optionals would add", () => {
    expect(
      computeTotales([line(1, 100), line(1, 200, 0, true)], 10).opcionales
    ).toBe(180);
  });

  it("without one, nothing changes", () => {
    const lines = [line(3, 33.33, 5), line(2, 18.5)];
    expect(computeTotales(lines, 0)).toEqual(computeTotales(lines));
  });

  it("reads only a percent from 0 to 100; anything else is none", () => {
    expect(readGlobalDiscount({ descuentoGlobalPct: 12.5 })).toBe(12.5);
    for (const value of [undefined, null, "5", -1, 101, Number.NaN])
      expect(readGlobalDiscount({ descuentoGlobalPct: value })).toBe(0);
    expect(readGlobalDiscount(null)).toBe(0);
  });
});

describe("list and PDF agree with the screen", () => {
  const rows = [
    { id: "a", quantity: [10], customFields: null },
    { id: "b", quantity: [1], customFields: { opcional: true } }
  ];
  const prices = [
    { quoteLineId: "a", quantity: 10, unitPrice: 100, discountPercent: 0.1 },
    { quoteLineId: "b", quantity: 1, unitPrice: 40, discountPercent: 0 }
  ];

  it("same total on the list", () => {
    expect(quoteTotalsFromRows(rows, prices, 5).total).toBe(991.8);
  });

  it("same numbers on the PDF, with the optional marked", () => {
    const pdf = buildQuotePdfRows(
      rows.map((row) => ({
        ...row,
        itemReadableId: row.id,
        description: row.id,
        unitOfMeasureCode: "EA"
      })),
      prices,
      5
    );
    expect(pdf.lista).toBe(1000);
    expect(pdf.descPartidas).toBe(100);
    expect(pdf.descGlobal).toBe(45);
    expect(pdf.neto).toBe(855);
    expect(pdf.iva).toBe(136.8);
    expect(pdf.total).toBe(991.8);
    expect(pdf.opcionales).toBe(38);
    expect(pdf.rows.map((row) => row.opcional)).toEqual([false, true]);
  });

  it("the PDF rounds like the screen, not line by line", () => {
    // 3 lines of 0.335 -> exact 1.005 rounds once; per-line rounding gives 1.02
    const three = ["a", "b", "c"].map((id) => ({
      id,
      quantity: [1],
      itemReadableId: id,
      description: id,
      unitOfMeasureCode: "EA",
      customFields: null
    }));
    const price = three.map(({ id }) => ({
      quoteLineId: id,
      quantity: 1,
      unitPrice: 0.335,
      discountPercent: 0
    }));
    expect(buildQuotePdfRows(three, price).total).toBe(
      quoteTotalsFromRows(three, price).total
    );
  });
});
