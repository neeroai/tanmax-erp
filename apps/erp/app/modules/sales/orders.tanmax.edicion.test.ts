// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  editRefusal,
  effectiveDiscount,
  netPrice,
  orderLineMoney,
  orderMoney
} from "./orders.tanmax.edicion";

describe("orderLineMoney", () => {
  it("reads a line whose unit price is already net", () => {
    expect(
      orderLineMoney({
        unitPrice: 90,
        customFields: { precioLista: 100, descuentoPct: 10 }
      })
    ).toEqual({ list: 100, discount: 10, net: 90 });
  });

  it("reads an older line that kept the list price beside its discount", () => {
    expect(
      orderLineMoney({ unitPrice: 100, customFields: { descuentoPct: 10 } })
    ).toEqual({ list: 100, discount: 10, net: 90 });
  });

  it("an unknown price stays unknown, never zero", () => {
    expect(orderLineMoney({ unitPrice: null, customFields: null })).toEqual({
      list: null,
      discount: 0,
      net: null
    });
  });
});

describe("netPrice", () => {
  it("rounds to cents", () => {
    expect(netPrice(33.33, 10)).toBe(30);
    expect(netPrice(45.55, 12.5)).toBe(39.86);
  });
});

describe("effectiveDiscount", () => {
  it("uses the stored discount, or the one the net price implies", () => {
    expect(effectiveDiscount({ list: 100, discount: 5, net: 95 })).toBe(5);
    expect(effectiveDiscount({ list: 100, discount: 0, net: 80 })).toBe(20);
    expect(effectiveDiscount({ list: null, discount: 0, net: null })).toBe(0);
  });
});

describe("editRefusal", () => {
  it("bounds quantity, discount and kit size", () => {
    expect(
      editRefusal({ operation: "setQuantity", lineId: "l", quantity: 0 })
    ).not.toBeNull();
    for (const discount of [-1, 100.1]) {
      expect(
        editRefusal({ operation: "setDiscount", lineId: "l", discount })
      ).not.toBeNull();
    }
    const item = { itemId: "i", quantity: 1 };
    expect(editRefusal({ operation: "add", items: [] })).not.toBeNull();
    expect(
      editRefusal({ operation: "add", items: Array(9).fill(item) })
    ).not.toBeNull();
    expect(
      editRefusal({ operation: "add", items: Array(8).fill(item) })
    ).toBeNull();
  });
});

describe("orderMoney", () => {
  it("charges the stored net price and shows the discount it leaves", () => {
    const money = orderMoney([
      {
        saleQuantity: 10,
        unitPrice: 11.52,
        customFields: { precioLista: 13.55, descuentoPct: 15 }
      },
      { salesOrderLineType: "Comment", saleQuantity: 5, unitPrice: 99 }
    ]);
    expect(money.subtotal).toBe(115.2);
    expect(money.descuento).toBe(14.98);
    expect(money.iva).toBe(18.43);
    expect(money.total).toBe(133.63);
  });

  it("counts a line without a price and adds nothing for it", () => {
    const money = orderMoney([
      { saleQuantity: 1, unitPrice: null, customFields: null },
      { saleQuantity: 2, unitPrice: 50, customFields: { precioLista: 50 } }
    ]);
    expect(money.unpriced).toBe(1);
    expect(money.subtotal).toBe(100);
  });
});
