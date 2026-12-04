// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { parseSaeSnapshot } from "./sae-snapshot";

const envelope = () => ({
  companyId: "company-a",
  capturedAt: "2026-12-03T06:00:00Z",
  complete: true,
  coverage: {
    production: true,
    cancellations: true,
    requests: true,
    mappings: true
  },
  orders: [
    {
      salesOrderId: "order-a",
      folio: "P1",
      orderType: "unico",
      productionComplete: true,
      cancelled: false,
      openRequestIds: ["11111111-1111-4111-8111-111111111111"]
    }
  ]
});

describe("SAE snapshot envelope", () => {
  it("accepts only the addressed company and complete source coverage", () => {
    const input = envelope();
    expect(parseSaeSnapshot(input, "company-a")).toEqual({
      type: "snapshot",
      data: input,
      complete: true
    });
    expect(parseSaeSnapshot(input, "company-b")).toEqual({ type: "invalid" });
    input.coverage.requests = false;
    expect(parseSaeSnapshot(input, "company-a")).toMatchObject({
      type: "snapshot",
      complete: false
    });
  });

  it("does not turn malformed or missing source facts into complete coverage", () => {
    const input = envelope();
    input.orders[0]!.openRequestIds = ["not-a-uuid"];
    expect(parseSaeSnapshot(input, "company-a")).toEqual({ type: "invalid" });
    expect(
      parseSaeSnapshot({ ...envelope(), capturedAt: "not-a-time" }, "company-a")
    ).toEqual({ type: "invalid" });
    expect(
      parseSaeSnapshot(
        { ...envelope(), orders: [{ folio: "P1" }] },
        "company-a"
      )
    ).toEqual({ type: "invalid" });
  });

  it("scopes mapping reads to the signed company", () => {
    expect(
      parseSaeSnapshot(
        { companyId: "company-a", command: "mappings" },
        "company-a"
      )
    ).toEqual({ type: "mappings" });
    expect(
      parseSaeSnapshot(
        { companyId: "company-a", command: "mappings" },
        "company-b"
      )
    ).toEqual({ type: "invalid" });
  });
});
