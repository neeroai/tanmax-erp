// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  ALL_ORDER_STATUSES,
  canTransitionOrder,
  ORDER_STATUS_FROM_QUOTE,
  getOrderTabStatuses,
  orderPartidaImporte,
  orderTotals,
  ORDER_TRANSITIONS,
  orderTabs
} from "./orders.tanmax";

describe("canTransitionOrder", () => {
  it("rejects Confirmed to In Production and allows Measured to In Production", () => {
    expect(canTransitionOrder("Confirmed", "In Production")).toBe(false);
    expect(canTransitionOrder("Measured", "In Production")).toBe(true);
  });

  it("follows today's Pedidos transitions", () => {
    expect(ORDER_TRANSITIONS.Confirmed).toEqual([
      "Measuring",
      "Measured",
      "Cancelled"
    ]);
    expect(canTransitionOrder("Installed", "Invoiced")).toBe(true);
    expect(canTransitionOrder("Ready", "Installed")).toBe(true);
    expect(canTransitionOrder("In Production", "Ready")).toBe(true);
    expect(canTransitionOrder("Measuring", "In Production")).toBe(false);
  });

  it("has no exits from the terminal states", () => {
    for (const to of ALL_ORDER_STATUSES) {
      expect(canTransitionOrder("Invoiced", to)).toBe(false);
      expect(canTransitionOrder("Cancelled", to)).toBe(false);
    }
  });

  it("lets a Carbon-only state go to Cancelled and nowhere else", () => {
    expect(canTransitionOrder("Draft", "Cancelled")).toBe(true);
    expect(canTransitionOrder("In Progress", "Cancelled")).toBe(true);
    expect(canTransitionOrder("Draft", "Confirmed")).toBe(false);
    expect(canTransitionOrder("In Progress", "Completed")).toBe(false);
  });

  it("rejects a state to itself", () => {
    for (const status of ALL_ORDER_STATUSES) {
      expect(canTransitionOrder(status, status)).toBe(false);
    }
  });
});

describe("orderTabs", () => {
  it("puts every state in exactly one tab other than todos", () => {
    const real = orderTabs.filter((tab) => tab.statuses !== null);
    for (const status of ALL_ORDER_STATUSES) {
      const hits = real.filter((tab) =>
        (tab.statuses as readonly string[]).includes(status)
      );
      expect(
        hits.map((tab) => tab.key),
        status
      ).toHaveLength(1);
    }
  });

  it("maps the Tanmax queues", () => {
    expect(getOrderTabStatuses("porautorizar")).toEqual(
      expect.arrayContaining(["Confirmed", "Measuring", "Measured"])
    );
    expect(getOrderTabStatuses("produccion")).toContain("In Production");
    expect(getOrderTabStatuses("terminados")).toContain("Ready");
    expect(getOrderTabStatuses("cerrados")).toEqual(
      expect.arrayContaining(["Installed", "Invoiced"])
    );
    expect(getOrderTabStatuses("cancelados")).toEqual(["Cancelled"]);
  });

  it("returns null for todos and unknown tabs", () => {
    expect(getOrderTabStatuses("todos")).toBeNull();
    expect(getOrderTabStatuses(null)).toBeNull();
    expect(getOrderTabStatuses("nope")).toBeNull();
  });
});

describe("orderTotals", () => {
  it("adds IVA 16% over the discounted subtotal", () => {
    const totals = orderTotals([
      { cantidad: 2, precio: 100, desc: 10 },
      { cantidad: 1, precio: 50, desc: 0 }
    ]);
    expect(totals.subtotal).toBeCloseTo(230);
    expect(totals.iva).toBeCloseTo(36.8);
    expect(totals.total).toBeCloseTo(266.8);
  });

  it("never turns a line without a price into $0", () => {
    expect(
      orderPartidaImporte({ cantidad: 3, precio: null, desc: 0 })
    ).toBeNull();
    const totals = orderTotals([
      { cantidad: 3, precio: null, desc: 0 },
      { cantidad: 1, precio: 100, desc: 0 }
    ]);
    expect(totals.subtotal).toBe(100);
    expect(totals.unpriced).toBe(1);
  });
});

describe("orderTotals matches the engine (computeTotales)", () => {
  it("gives 635.41 for PEDTMX07's lines, not 635.42", () => {
    const totals = orderTotals([
      { cantidad: 2.97, precio: 154.73, desc: 0 },
      { cantidad: 0.96, precio: 91.9, desc: 0 }
    ]);
    expect(totals.subtotal).toBe(547.77);
    expect(totals.iva).toBe(87.64);
    expect(totals.total).toBe(635.41);
  });

  it("rounds each line amount once", () => {
    expect(
      orderPartidaImporte({ cantidad: 2.97, precio: 154.73, desc: 0 })
    ).toBe(459.55);
  });

  it("flags incompleto when a line has no price", () => {
    const totals = orderTotals([
      { cantidad: 1, precio: null, desc: 0 },
      { cantidad: 1, precio: 100, desc: 0 }
    ]);
    expect(totals.incompleto).toBe(true);
    expect(totals.total).toBe(116);
  });
});

describe("a pedido converted from a quote", () => {
  // Today every pedido is born «confirmado» (tanmax-admin
  // supabase/migrations/518_pedidos_citas_shadow.sql:65), never in one of
  // Carbon's shipping states.
  it("starts Confirmed, a Tanmax state with a forward transition", () => {
    expect(ORDER_STATUS_FROM_QUOTE).toBe("Confirmed");
    expect(canTransitionOrder(ORDER_STATUS_FROM_QUOTE, "Measuring")).toBe(true);
  });
});
