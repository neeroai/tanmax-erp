// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { tabOf } from "./quotes.tanmax";
import { primaryAction } from "./quotes.tanmax.accion";

describe("one primary action per state (COT-A20)", () => {
  it.each([
    ["Draft", "approve"],
    ["Sent", "convert"],
    ["Viewed", "convert"],
    ["Accepted", "convert"],
    ["Overdue", "revise"],
    ["Ordered", "order"],
    ["Partial", "order"]
  ])("%s → %s", (state, action) => {
    expect(primaryAction(state, true)).toBe(action);
  });

  it("offers none while measuring, discarded or waiting for a decision", () => {
    for (const state of [
      "Measuring",
      "Technical Exception",
      "Approved",
      "Discard Requested",
      "Cancelled",
      "Lost",
      "Expired"
    ]) {
      expect(primaryAction(state, true), state).toBeNull();
    }
  });

  it("offers none on a replaced revision", () => {
    expect(primaryAction("Sent", false)).toBeNull();
  });
});

describe("the tab a quote is in (COT-A21)", () => {
  it.each([
    ["Draft", "Draft", "revision"],
    ["Measuring", "Measuring", "revision"],
    ["Approved", "Approved", "porenviar"],
    ["Sent", "Sent", "enviadas"],
    ["Viewed", "Viewed", "enviadas"],
    ["Sent", "Overdue", "vencidas"],
    ["Viewed", "Overdue", "vencidas"],
    ["Expired", "Expired", "vencidas"],
    ["Accepted", "Accepted", "aceptadas"],
    ["Ordered", "Ordered", "pedido"],
    ["Technical Exception", "Technical Exception", "nomedir"],
    ["Cancelled", "Cancelled", "descartadas"]
  ])("%s shown as %s → %s", (status, shown, tab) => {
    expect(tabOf(status, shown)).toBe(tab);
  });
});
