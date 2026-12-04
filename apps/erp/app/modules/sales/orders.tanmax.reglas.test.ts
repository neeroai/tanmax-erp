// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  nextStep,
  orderRefusalCode,
  orderSteps,
  parseDownPaymentAmount,
  receiptRefusal,
  takesDownPayment
} from "./orders.tanmax.reglas";

const states = (input: Parameters<typeof orderSteps>[0]) =>
  orderSteps(input).map((s) => s.state);

describe("orderSteps", () => {
  it("opens one step at a time", () => {
    const base = { status: "Measured", approved: [], pending: [] };
    expect(states({ ...base, hasDownPayment: false })).toEqual([
      "waiting",
      "waiting",
      "waiting"
    ]);
    expect(states({ ...base, hasDownPayment: true })).toEqual([
      "ready",
      "waiting",
      "waiting"
    ]);
    expect(
      states({ ...base, hasDownPayment: true, approved: ["Supply"] })
    ).toEqual(["approved", "ready", "waiting"]);
    expect(
      states({
        ...base,
        hasDownPayment: true,
        approved: ["Supply", "Production"],
        pending: ["Delivery"]
      })
    ).toEqual(["approved", "approved", "pending"]);
  });

  it("holds production until the order is measured", () => {
    const steps = orderSteps({
      status: "Confirmed",
      hasDownPayment: true,
      approved: ["Supply"],
      pending: []
    });
    expect(steps[1]!.state).toBe("waiting");
    expect(nextStep(steps)).toBeNull();
  });
});

describe("parseDownPaymentAmount", () => {
  it("takes money above zero with up to two decimals", () => {
    expect(parseDownPaymentAmount("1500.50")).toBe(1500.5);
    for (const bad of ["", "0", "-1", "1.234", "abc", "1,500", null]) {
      expect(parseDownPaymentAmount(bad)).toBeNull();
    }
  });
});

describe("receiptRefusal", () => {
  it("takes a PDF or image up to 4 MB", () => {
    expect(receiptRefusal({ size: 10, type: "application/pdf" })).toBeNull();
    expect(receiptRefusal({ size: 0, type: "application/pdf" })).not.toBeNull();
    expect(receiptRefusal({ size: 10, type: "text/html" })).not.toBeNull();
    expect(
      receiptRefusal({ size: 4 * 1024 * 1024 + 1, type: "image/png" })
    ).not.toBeNull();
  });
});

describe("takesDownPayment", () => {
  it("excludes a production and a cancelled order", () => {
    expect(takesDownPayment({ status: "Confirmed", tipo: "base" })).toBe(true);
    expect(takesDownPayment({ status: "Confirmed", tipo: "produccion" })).toBe(
      false
    );
    expect(takesDownPayment({ status: "Cancelled", tipo: null })).toBe(false);
  });
});

describe("orderRefusalCode", () => {
  it("reads the code of a database refusal and nothing else", () => {
    expect(
      orderRefusalCode("APPROVAL_OUT_OF_ORDER: production needs supply")
    ).toBe("APPROVAL_OUT_OF_ORDER");
    expect(orderRefusalCode("duplicate key")).toBeNull();
    expect(orderRefusalCode("SOME_OTHER: thing")).toBeNull();
  });
});
