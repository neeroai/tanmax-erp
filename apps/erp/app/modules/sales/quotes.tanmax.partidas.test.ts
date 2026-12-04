// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  auditRefusal,
  hasKnownCostPrice,
  hasKnownSalePrice,
  newPartidaDefaults,
  planPartidaEdit
} from "./quotes.tanmax.partidas";

const price = { unitPrice: 72.82, discountPercent: 0, quantity: 44.8 };

describe("planPartidaEdit", () => {
  it("moves the price row to the new cantidad and keeps unitPrice", () => {
    expect(
      planPartidaEdit({ quantity: [44.8], price, edit: { cantidad: 45 } })
    ).toEqual({
      ok: true,
      quantity: [45],
      price: { quantity: 45, unitPrice: 72.82, discountPercent: 0 }
    });
  });

  it("rounds cantidad to 2 decimals", () => {
    const result = planPartidaEdit({
      quantity: [1],
      price,
      edit: { cantidad: 2.345 }
    });
    expect(result).toMatchObject({ ok: true, quantity: [2.35] });
  });

  it("turns descuento 10 into the fraction 0.1", () => {
    const result = planPartidaEdit({
      quantity: [44.8],
      price,
      edit: { descuentoPct: 10 }
    });
    expect(result).toEqual({
      ok: true,
      quantity: [44.8],
      price: { quantity: 44.8, unitPrice: 72.82, discountPercent: 0.1 }
    });
  });

  it("rounds the descuento fraction to 5 decimals", () => {
    const result = planPartidaEdit({
      quantity: [44.8],
      price,
      edit: { descuentoPct: 12.345 }
    });
    expect(result).toMatchObject({
      ok: true,
      price: { discountPercent: 0.12345 }
    });
    const long = planPartidaEdit({
      quantity: [44.8],
      price,
      edit: { descuentoPct: 12.3456789 }
    });
    expect(long).toMatchObject({
      ok: true,
      price: { discountPercent: 0.12346 }
    });
  });

  it("accepts the bounds 0 and 100", () => {
    expect(
      planPartidaEdit({ quantity: [1], price, edit: { descuentoPct: 0 } })
    ).toMatchObject({
      ok: true,
      price: { discountPercent: 0 }
    });
    expect(
      planPartidaEdit({ quantity: [1], price, edit: { descuentoPct: 100 } })
    ).toMatchObject({
      ok: true,
      price: { discountPercent: 1 }
    });
  });

  it("rejects cantidad 0, negative and non-finite", () => {
    for (const cantidad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        planPartidaEdit({ quantity: [44.8], price, edit: { cantidad } }).ok
      ).toBe(false);
    }
  });

  it("rejects a cantidad that rounds to 0", () => {
    expect(
      planPartidaEdit({ quantity: [1], price, edit: { cantidad: 0.004 } }).ok
    ).toBe(false);
  });

  it("rejects descuento outside 0..100", () => {
    for (const descuentoPct of [101, -0.5, Number.NaN]) {
      expect(
        planPartidaEdit({ quantity: [44.8], price, edit: { descuentoPct } }).ok
      ).toBe(false);
    }
  });

  it("returns price null when there is no price row, never a 0 unitPrice", () => {
    const result = planPartidaEdit({
      quantity: [3],
      price: null,
      edit: { cantidad: 5, descuentoPct: 10 }
    });
    expect(result).toEqual({ ok: true, quantity: [5], price: null });
  });

  it("an edit that changes nothing returns the same values", () => {
    const withDiscount = {
      unitPrice: 72.82,
      discountPercent: 0.1,
      quantity: 44.8
    };
    expect(
      planPartidaEdit({
        quantity: [44.8],
        price: withDiscount,
        edit: { cantidad: 44.8, descuentoPct: 10 }
      })
    ).toEqual({
      ok: true,
      quantity: [44.8],
      price: { quantity: 44.8, unitPrice: 72.82, discountPercent: 0.1 }
    });
    expect(
      planPartidaEdit({ quantity: [44.8], price: withDiscount, edit: {} })
    ).toEqual({
      ok: true,
      quantity: [44.8],
      price: { quantity: 44.8, unitPrice: 72.82, discountPercent: 0.1 }
    });
  });

  it("keeps the current cantidad when only descuento is edited", () => {
    const result = planPartidaEdit({
      quantity: [7.5],
      price: { ...price, quantity: 7.5 },
      edit: { descuentoPct: 5 }
    });
    expect(result).toMatchObject({
      ok: true,
      quantity: [7.5],
      price: { quantity: 7.5, discountPercent: 0.05 }
    });
  });

  describe("unitPrice edit", () => {
    it("changes the unit price, keeps cantidad and descuento, and reports the old one", () => {
      const result = planPartidaEdit({
        quantity: [44.8],
        price: { ...price, discountPercent: 0.1 },
        edit: { unitPrice: 80 }
      });
      expect(result).toEqual({
        ok: true,
        quantity: [44.8],
        price: { quantity: 44.8, unitPrice: 80, discountPercent: 0.1 },
        unitPriceChange: { from: 72.82, to: 80 }
      });
    });

    it("creates the price row when the line has none", () => {
      const result = planPartidaEdit({
        quantity: [3],
        price: null,
        edit: { unitPrice: 12.5 }
      });
      expect(result).toEqual({
        ok: true,
        quantity: [3],
        price: { quantity: 3, unitPrice: 12.5, discountPercent: 0 },
        unitPriceChange: { from: null, to: 12.5 }
      });
    });

    it("creates the row with the discount and cantidad edited in the same request", () => {
      const result = planPartidaEdit({
        quantity: [3],
        price: null,
        edit: { unitPrice: 10, cantidad: 4, descuentoPct: 5 }
      });
      expect(result).toMatchObject({
        ok: true,
        quantity: [4],
        price: { quantity: 4, unitPrice: 10, discountPercent: 0.05 }
      });
    });

    it("rounds to 5 decimals", () => {
      const result = planPartidaEdit({
        quantity: [1],
        price,
        edit: { unitPrice: 1.234567 }
      });
      expect(result).toMatchObject({ ok: true, price: { unitPrice: 1.23457 } });
    });

    it("rejects 0, negative, non-finite and a price that rounds to 0", () => {
      for (const unitPrice of [
        0,
        -5,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        0.000001
      ]) {
        expect(
          planPartidaEdit({ quantity: [1], price, edit: { unitPrice } }).ok
        ).toBe(false);
        expect(
          planPartidaEdit({ quantity: [1], price: null, edit: { unitPrice } })
            .ok
        ).toBe(false);
      }
    });

    it("an unchanged unit price is not a change", () => {
      const result = planPartidaEdit({
        quantity: [44.8],
        price,
        edit: { unitPrice: 72.82 }
      });
      expect(result).toMatchObject({ ok: true });
      expect(result).not.toHaveProperty("unitPriceChange");
    });

    it("a cantidad-only edit reports no unit price change", () => {
      const result = planPartidaEdit({
        quantity: [44.8],
        price,
        edit: { cantidad: 45 }
      });
      expect(result).not.toHaveProperty("unitPriceChange");
    });
  });
});

describe("hasKnownSalePrice", () => {
  const base = {
    step: "Base Price",
    source: "Item Unit Sale Price",
    amount: 0
  };

  it("an item with a sale price is priced", () => {
    expect(hasKnownSalePrice({ unitSalePrice: 154.73, trace: [base] })).toBe(
      true
    );
  });

  it("no sale price and no override is unknown, so no row is written", () => {
    expect(hasKnownSalePrice({ unitSalePrice: null, trace: [base] })).toBe(
      false
    );
    expect(hasKnownSalePrice({ unitSalePrice: undefined, trace: [base] })).toBe(
      false
    );
  });

  it("a customer, type or all-customers override prices an item with no sale price", () => {
    for (const step of ["Override", "Type Override", "All Override"]) {
      expect(
        hasKnownSalePrice({
          unitSalePrice: null,
          trace: [base, { step, source: "x", amount: 10 }]
        })
      ).toBe(true);
    }
  });

  it("a pricing rule step alone does not make a missing price known", () => {
    expect(
      hasKnownSalePrice({
        unitSalePrice: null,
        trace: [base, { step: "Rule", source: "x", amount: 0 }]
      })
    ).toBe(false);
  });
});

describe("auditRefusal", () => {
  it("refuses a unit price edit while the audit log is off", () => {
    expect(
      auditRefusal({ unitPriceEdited: true, auditLogEnabled: false })
    ).toBe("Price edits need the audit log on");
  });

  it("lets a price edit through when the audit log is on", () => {
    expect(
      auditRefusal({ unitPriceEdited: true, auditLogEnabled: true })
    ).toBeNull();
  });

  it("never blocks cantidad or descuento edits", () => {
    expect(
      auditRefusal({ unitPriceEdited: false, auditLogEnabled: false })
    ).toBeNull();
  });
});

describe("hasKnownCostPrice", () => {
  const base = { step: "Base Price", source: "Supplier", amount: 0 };

  it("a supplier price or cost rollup above zero is a known price", () => {
    expect(hasKnownCostPrice({ basePrice: 12.5, trace: [base] })).toBe(true);
  });

  it("a fallback 0 base with no override is unknown, so no row", () => {
    expect(hasKnownCostPrice({ basePrice: 0, trace: [base] })).toBe(false);
    expect(hasKnownCostPrice({ basePrice: null, trace: [base] })).toBe(false);
    expect(hasKnownCostPrice({ basePrice: undefined, trace: [] })).toBe(false);
  });

  it("an override prices an item whose base is 0", () => {
    for (const step of ["Override", "Type Override", "All Override"]) {
      expect(
        hasKnownCostPrice({
          basePrice: 0,
          trace: [base, { step, source: "x", amount: 10 }]
        })
      ).toBe(true);
    }
  });
});

describe("newPartidaDefaults", () => {
  const taxed = { taxPercent: 0.16, taxCodeId: "tc1" };

  it("takes the item's name, method and unit, with quantity [1]", () => {
    expect(
      newPartidaDefaults({
        quoteId: "q1",
        userId: "u1",
        itemId: "i1",
        item: {
          name: "Persiana",
          type: "Part",
          defaultMethodType: "Pull from Inventory",
          unitOfMeasureCode: "M2",
          taxable: true
        },
        tax: taxed
      })
    ).toEqual({
      quoteId: "q1",
      itemId: "i1",
      itemType: "Part",
      estimatorId: "u1",
      description: "Persiana",
      methodType: "Pull from Inventory",
      unitOfMeasureCode: "M2",
      status: "Not Started",
      quantity: [1],
      taxPercent: 0.16,
      taxCodeId: "tc1"
    });
  });

  it("a service is sold in EA, a non-taxable item takes no tax", () => {
    const result = newPartidaDefaults({
      quoteId: "q1",
      userId: "u1",
      itemId: "i1",
      item: {
        name: "Instalacion",
        type: "Service",
        defaultMethodType: null,
        unitOfMeasureCode: "HR",
        taxable: false
      },
      tax: taxed
    });
    expect(result).toMatchObject({
      unitOfMeasureCode: "EA",
      methodType: "Make to Order",
      taxPercent: 0,
      taxCodeId: undefined
    });
  });

  it("falls back to EA and the item id when the item has no unit or name", () => {
    expect(
      newPartidaDefaults({
        quoteId: "q1",
        userId: "u1",
        itemId: "i1",
        item: {
          name: "",
          type: "Part",
          defaultMethodType: "Purchase to Order",
          unitOfMeasureCode: null,
          taxable: null
        },
        tax: { taxPercent: 0, taxCodeId: undefined }
      })
    ).toMatchObject({ unitOfMeasureCode: "EA", description: "i1" });
  });
});
