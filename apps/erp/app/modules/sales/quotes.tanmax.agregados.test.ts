// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { quoteTotalsFromRows } from "./quotes.tanmax.agregados";
import { computeTotales } from "./quotes.tanmax.totales";

describe("quoteTotalsFromRows", () => {
  it("matches computeTotales on the detail's rows (no per-line drift)", () => {
    const lines = [
      { id: "a", quantity: [3.33] },
      { id: "b", quantity: [1] }
    ];
    const prices = [
      { quoteLineId: "a", unitPrice: 12.345, discountPercent: 0.05 },
      { quoteLineId: "b", unitPrice: 99.99, discountPercent: 0 }
    ];
    const detail = computeTotales([
      { cantidad: 3.33, unitPrice: 12.345, descuentoPct: 5 },
      { cantidad: 1, unitPrice: 99.99, descuentoPct: 0 }
    ]);
    const got = quoteTotalsFromRows(lines, prices);
    expect(got.total).toBe(detail.total);
    expect(got.incompleto).toBe(false);
  });

  it("flags a line without a price as incompleto and leaves it out", () => {
    const got = quoteTotalsFromRows(
      [
        { id: "a", quantity: [2] },
        { id: "b", quantity: [1] }
      ],
      [{ quoteLineId: "a", unitPrice: 10, discountPercent: 0 }]
    );
    expect(got.incompleto).toBe(true);
    expect(got.total).toBe(23.2);
  });

  it("is 0 and complete for a quote with no lines", () => {
    expect(quoteTotalsFromRows([], [])).toEqual({
      total: 0,
      incompleto: false
    });
  });
});
