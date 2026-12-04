// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { computeTotales } from "./quotes.tanmax.totales";

describe("computeTotales", () => {
  it("matches the engine on quote_BaoiMFHGvn84WQvtUw2KpE (635.41, not 635.42)", () => {
    const result = computeTotales([
      { cantidad: 2.97, unitPrice: 154.73, descuentoPct: 0 },
      { cantidad: 0.96, unitPrice: 91.9, descuentoPct: 0 }
    ]);
    // 2.97 x 154.73 = 459.5481 -> 459.55 ; 0.96 x 91.90 = 88.224 -> 88.22
    // subtotal = round(459.5481 + 88.224 = 547.7721) = 547.77
    // IVA = round(547.77 x 0.16 = 87.6432) = 87.64 ; total = 635.41
    expect(result.lines.map((l) => l.importe)).toEqual([459.55, 88.22]);
    expect(result.subtotal).toBe(547.77);
    expect(result.iva).toBe(87.64);
    expect(result.total).toBe(635.41);
    expect(result.incompleto).toBe(false);
  });

  it("applies a 10 % discount per line", () => {
    const result = computeTotales([
      { cantidad: 3, unitPrice: 100.5, descuentoPct: 10 },
      { cantidad: 2, unitPrice: 19.99, descuentoPct: 0 }
    ]);
    // line 1: neto = 100.50 x 0.9 = 90.45 ; x 3 = 271.35
    // line 2: neto = 19.99 ; x 2 = 39.98
    // subtotal = 271.35 + 39.98 = 311.33
    // bruto = 301.50 + 39.98 = 341.48 ; descuento = 341.48 - 311.33 = 30.15 (8.83 %)
    // IVA = round(311.33 x 0.16 = 49.8128) = 49.81 ; total = 361.14
    expect(result.lines.map((l) => l.importe)).toEqual([271.35, 39.98]);
    expect(result.subtotal).toBe(311.33);
    expect(result.descuento).toBe(30.15);
    expect(result.descuentoPct).toBe(8.83);
    expect(result.iva).toBe(49.81);
    expect(result.total).toBe(361.14);
    expect(result.incompleto).toBe(false);
  });

  it("a null price is null, flags incompleto and never counts as 0", () => {
    const result = computeTotales([
      { cantidad: 2.97, unitPrice: 154.73, descuentoPct: 0 },
      { cantidad: 5, unitPrice: null, descuentoPct: 0 },
      { cantidad: 0.96, unitPrice: 91.9, descuentoPct: 0 }
    ]);
    expect(result.lines[1]?.importe).toBeNull();
    expect(result.incompleto).toBe(true);
    expect(result.subtotal).toBe(547.77);
    expect(result.iva).toBe(87.64);
    expect(result.total).toBe(635.41);
  });

  it("a quote with no priced line has zero totals and is incompleto", () => {
    const result = computeTotales([
      { cantidad: 1, unitPrice: null, descuentoPct: 0 }
    ]);
    expect(result.lines[0]?.importe).toBeNull();
    expect(result.incompleto).toBe(true);
    expect(result.total).toBe(0);
  });

  it("an empty quote is complete", () => {
    expect(computeTotales([]).incompleto).toBe(false);
  });
});
