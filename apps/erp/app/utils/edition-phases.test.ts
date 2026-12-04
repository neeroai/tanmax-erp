// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { phaseOfRoute } from "./edition-phases";
import { visibleRoutes } from "./nav";

const everyone = { has: () => true };

describe("phaseOfRoute", () => {
  it("ships an entry that is not listed", () => {
    expect(phaseOfRoute({ to: "/x/inventory/receipts" })).toBeUndefined();
  });

  it("marks a later-phase entry soon and a dropped one hidden", () => {
    expect(phaseOfRoute({ to: "/x/accounting/journals" })).toBe("soon");
    expect(phaseOfRoute({ to: "/x/accounting/fleet" })).toBe("hidden");
  });

  it("tells apart views that share a path by their q", () => {
    expect(phaseOfRoute({ to: "/x/documents", q: "my" })).toBe("soon");
    expect(phaseOfRoute({ to: "/x/documents" })).toBeUndefined();
  });

  it("marks the filtered receipt views soon, not the list", () => {
    expect(
      phaseOfRoute({ to: "/x/inventory/receipts?filter=inspectionStatus" })
    ).toBe("soon");
  });
});

describe("visibleRoutes", () => {
  it("drops hidden entries and keeps soon ones", () => {
    const routes = [
      { to: "/x/accounting/fleet" },
      { to: "/x/accounting/journals" },
      { to: "/x/inventory/receipts" }
    ];
    expect(visibleRoutes(routes, everyone).map((r) => r.to)).toEqual([
      "/x/accounting/journals",
      "/x/inventory/receipts"
    ]);
  });
});
