// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-E7, COT-E12: «Vencida» is computed from the stored status and the date.

import { describe, expect, it } from "vitest";
import { lifecycleStatus } from "./quotes.tanmax.ciclo";

describe("lifecycleStatus", () => {
  it("is Overdue for a Sent or Viewed quote whose vigencia is before today", () => {
    expect(lifecycleStatus("Sent", "2026-12-01", "2026-12-02")).toBe("Overdue");
    expect(lifecycleStatus("Viewed", "2026-11-30", "2026-12-02")).toBe(
      "Overdue"
    );
  });

  it("is not Overdue on the vigencia day itself", () => {
    expect(lifecycleStatus("Sent", "2026-12-02", "2026-12-02")).toBe("Sent");
  });

  it("never turns other states into Overdue", () => {
    for (const status of [
      "Draft",
      "Approved",
      "Accepted",
      "Ordered",
      "Cancelled"
    ]) {
      expect(lifecycleStatus(status, "2020-01-01", "2026-12-02")).toBe(status);
    }
  });

  it("keeps the status when the date is unknown", () => {
    expect(lifecycleStatus("Sent", null, "2026-12-02")).toBe("Sent");
    expect(lifecycleStatus("Sent", "", "2026-12-02")).toBe("Sent");
  });

  it("reads a timestamp by its date part", () => {
    expect(
      lifecycleStatus("Sent", "2026-12-01T00:00:00+00:00", "2026-12-02")
    ).toBe("Overdue");
  });
});
