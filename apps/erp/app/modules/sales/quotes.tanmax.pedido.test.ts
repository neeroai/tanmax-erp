// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-E4: a discard is refused while a living order exists.

import { describe, expect, it } from "vitest";
import { livingOrderRefusal } from "./quotes.tanmax.pedido";

describe("livingOrderRefusal", () => {
  it("refuses a discard when an order is not Cancelled", () => {
    for (const status of ["Discard Requested", "Cancelled"]) {
      expect(livingOrderRefusal(status, ["Confirmed"])).toMatch(/order/i);
      expect(livingOrderRefusal(status, ["Cancelled", "Draft"])).toMatch(
        /order/i
      );
    }
  });

  it("allows it when every order is Cancelled or there is none", () => {
    expect(livingOrderRefusal("Cancelled", [])).toBeNull();
    expect(livingOrderRefusal("Cancelled", ["Cancelled"])).toBeNull();
  });

  it("ignores other statuses", () => {
    expect(livingOrderRefusal("Draft", ["Confirmed"])).toBeNull();
  });
});
