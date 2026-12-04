// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { serviceVisitOrderLabel } from "./service-visit";

describe("the order on a service visit", () => {
  it("uses the SAE folio first in both office and field", () => {
    expect(
      serviceVisitOrderLabel({
        salesOrderId: "PED-000184",
        customFields: { saeFolio: "P05007" }
      })
    ).toBe("P05007");
  });

  it("falls back to the Carbon number when no SAE folio is available", () => {
    expect(serviceVisitOrderLabel({ salesOrderId: "PED-000184" })).toBe(
      "PED-000184"
    );
    expect(
      serviceVisitOrderLabel({
        salesOrderId: "PED-000184",
        customFields: { saeFolio: 123 }
      })
    ).toBe("PED-000184");
    expect(serviceVisitOrderLabel(null)).toBe("");
  });
});
