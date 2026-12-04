// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { onlyCustomer, phoneDigits } from "./inbox-links";

describe("the customer of a sender", () => {
  it("is linked only when exactly one matches", () => {
    expect(onlyCustomer([{ customerId: "c1" }])).toBe("c1");
    expect(onlyCustomer([{ customerId: "c1" }, { customerId: "c1" }])).toBe(
      "c1"
    );
    expect(onlyCustomer([{ customerId: "c1" }, { customerId: "c2" }])).toBe(
      null
    );
    expect(onlyCustomer([{ customerId: null }])).toBe(null);
    expect(onlyCustomer([])).toBe(null);
  });

  it("compares phones by their last ten digits", () => {
    expect(phoneDigits("5215512345678")).toBe("5512345678");
    expect(phoneDigits("+52 (55) 1234-5678")).toBe("5512345678");
    expect(phoneDigits("12345")).toBe(null);
    expect(phoneDigits(null)).toBe(null);
  });
});
