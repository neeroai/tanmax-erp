// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  directItems,
  directMoney,
  orderFromForm,
  quoteConvertValidator
} from "./orders.tanmax.alta";

const confirm = { notification: "None" as const };
const order = { proyecto: "Casa 12", closeDate: "2026-12-01", tipo: "unico" };

describe("quoteConvertValidator", () => {
  it("accepts a single order without delivery date", () => {
    const r = quoteConvertValidator.safeParse({
      ...confirm,
      ...order,
      deliveryDate: "",
      baseOrderId: ""
    });
    expect(r.success).toBe(true);
    if (r.success) expect(orderFromForm(r.data).deliveryDate).toBeNull();
  });

  it("requires the project and the close date", () => {
    const r = quoteConvertValidator.safeParse({
      ...confirm,
      ...order,
      proyecto: " ",
      closeDate: ""
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      const paths = r.error.issues.map((i) => i.path[0]);
      expect(paths).toContain("proyecto");
      expect(paths).toContain("closeDate");
    }
  });

  it("asks a production order for its base order", () => {
    const r = quoteConvertValidator.safeParse({
      ...confirm,
      ...order,
      tipo: "produccion"
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]?.path).toEqual(["baseOrderId"]);
  });

  it("drops the base order of a non production order", () => {
    const r = quoteConvertValidator.parse({
      ...confirm,
      ...order,
      baseOrderId: "so1"
    });
    expect(orderFromForm(r).baseOrderId).toBeNull();
  });
});

describe("direct order rows", () => {
  const rows = [
    { key: "a", itemId: "i1", quantity: 2 },
    { key: "b", itemId: "", quantity: 1 },
    { key: "c", itemId: "i2", quantity: 0 },
    { key: "d", itemId: "i3", quantity: 1 }
  ];

  it("sends only the rows with a product and a quantity", () => {
    expect(directItems(rows)).toEqual([
      { itemId: "i1", quantity: 2 },
      { itemId: "i3", quantity: 1 }
    ]);
  });

  it("totals the known prices and counts the unknown ones", () => {
    const money = directMoney(rows, { i1: 100 });
    expect(money.subtotal).toBe(200);
    expect(money.unpriced).toBe(1);
  });
});
