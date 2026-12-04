// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  daysBehind,
  isVisitDay,
  nextVisitDay,
  serviceVisitValidator
} from "./service.visits";

describe("visit calendar dates", () => {
  it("rejects invalid calendar dates instead of moving them into another month", () => {
    expect(isVisitDay("2027-02-30")).toBe(false);
    expect(isVisitDay("2027-02-29")).toBe(false);
    expect(isVisitDay("2028-02-29")).toBe(true);
    expect(isVisitDay("2027-13-01")).toBe(false);
  });

  it("does not accept an invalid date in the scheduling form", () => {
    const result = serviceVisitValidator.safeParse({
      visitTypeId: "type",
      customerId: "customer",
      customerLocationId: "site",
      visitDate: "2027-02-30",
      slot: "Morning"
    });
    expect(result.success).toBe(false);
  });

  it("moves a weekend to the next working day across the month and year", () => {
    expect(nextVisitDay("2028-12-30")).toBe("2029-01-01");
  });

  it("counts calendar days across a leap day", () => {
    expect(
      daysBehind({ visitDate: "2028-02-28", status: "Scheduled" }, "2028-03-01")
    ).toBe(2);
  });
});
