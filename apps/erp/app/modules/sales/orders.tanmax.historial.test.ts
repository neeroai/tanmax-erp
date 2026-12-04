// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  describeChange,
  mergeTimeline,
  orderEditBlock,
  stepBlock
} from "./orders.tanmax.historial";

describe("mergeTimeline", () => {
  it("merges the four sources newest first, comparing instants not text", () => {
    const merged = mergeTimeline({
      transitions: [
        {
          id: "t1",
          fromStatus: "Draft",
          status: "Confirmed",
          notes: null,
          createdBy: "u1",
          createdAt: "2026-12-01T10:00:00+00:00"
        }
      ],
      downPayments: [
        {
          id: "d1",
          amount: 100,
          status: "Pending",
          createdBy: "u2",
          createdAt: "2026-12-01T12:00:00Z"
        }
      ],
      approvals: [
        {
          id: "a1",
          documentType: "salesOrderSupply",
          status: "Approved",
          requestedBy: "u3",
          requestedAt: "2026-12-01T09:00:00+00:00",
          decisionBy: "u4",
          decisionAt: "2026-12-01T12:00:00.5+00:00",
          decisionNotes: null
        }
      ],
      versions: [
        {
          id: "v1",
          version: 1,
          operation: "setQuantity",
          createdBy: "u1",
          createdAt: "2026-12-01T11:00:00+00:00"
        }
      ]
    });
    expect(merged.map((e) => `${e.kind}:${e.id}`)).toEqual([
      "approval-decision:a1",
      "downPayment:d1",
      "edit:v1",
      "transition:t1",
      "approval-request:a1"
    ]);
  });

  it("keeps a source that is empty out of the way", () => {
    expect(
      mergeTimeline({
        transitions: [],
        downPayments: [],
        approvals: [],
        versions: []
      })
    ).toEqual([]);
  });

  it("does not list a decision for a request that still waits", () => {
    const merged = mergeTimeline({
      transitions: [],
      downPayments: [],
      versions: [],
      approvals: [
        {
          id: "a1",
          documentType: "salesOrderCancellation",
          status: "Pending",
          requestedBy: "u1",
          requestedAt: "2026-12-01T09:00:00+00:00",
          decisionBy: null,
          decisionAt: null,
          decisionNotes: null
        }
      ]
    });
    expect(merged.map((e) => e.kind)).toEqual(["approval-request"]);
  });
});

describe("describeChange", () => {
  const line = {
    itemId: "i1",
    description: "Roller",
    quantity: 2,
    unit: "EA",
    list: 100,
    discount: 10,
    net: 90
  };

  it("names a quantity change from and to", () => {
    expect(
      describeChange({
        operation: "setQuantity",
        before: line,
        after: { ...line, quantity: 5 }
      })
    ).toEqual({
      kind: "quantity",
      subject: "Roller",
      from: "2",
      to: "5"
    });
  });

  it("names a discount change in percent", () => {
    expect(
      describeChange({
        operation: "setDiscount",
        before: line,
        after: { ...line, discount: 15 }
      })
    ).toMatchObject({ kind: "discount", from: "10%", to: "15%" });
  });

  it("names a product swap by its descriptions", () => {
    expect(
      describeChange({
        operation: "setItem",
        before: line,
        after: { ...line, description: "Blind" }
      })
    ).toMatchObject({ kind: "item", from: "Roller", to: "Blind" });
  });

  it("lists what an add brought in and what a remove took out", () => {
    expect(
      describeChange({
        operation: "add",
        before: null,
        after: [line, { ...line, description: "Blind", quantity: 1 }]
      })
    ).toMatchObject({ kind: "add", to: "Roller × 2, Blind × 1", from: null });
    expect(
      describeChange({ operation: "remove", before: line, after: null })
    ).toMatchObject({ kind: "remove", from: "Roller × 2", to: null });
  });

  it("shows a missing delivery date as a dash, never a made-up one", () => {
    expect(
      describeChange({
        operation: "setDeliveryDate",
        before: { date: null },
        after: { date: "2026-12-20" }
      })
    ).toMatchObject({ kind: "deliveryDate", from: "—", to: "2026-12-20" });
  });

  it("survives a shape it does not know", () => {
    expect(
      describeChange({ operation: "setQuantity", before: 7, after: "x" })
    ).toMatchObject({ kind: "quantity", from: "—", to: "—" });
    expect(
      describeChange({ operation: "other", before: null, after: null })
    ).toMatchObject({ kind: "other" });
  });
});

describe("stepBlock", () => {
  it("says why the next authorization cannot be given yet", () => {
    expect(
      stepBlock("Supply", {
        status: "Confirmed",
        hasDownPayment: false,
        approved: []
      })
    ).toBe("downPayment");
    expect(
      stepBlock("Production", {
        status: "Measured",
        hasDownPayment: true,
        approved: []
      })
    ).toBe("previousStep");
    expect(
      stepBlock("Production", {
        status: "Measuring",
        hasDownPayment: true,
        approved: ["Supply"]
      })
    ).toBe("measure");
    expect(
      stepBlock("Delivery", {
        status: "In Production",
        hasDownPayment: true,
        approved: ["Supply"]
      })
    ).toBe("previousStep");
  });

  it("has no reason once the step is ready", () => {
    expect(
      stepBlock("Supply", {
        status: "Confirmed",
        hasDownPayment: true,
        approved: []
      })
    ).toBeNull();
    expect(
      stepBlock("Delivery", {
        status: "In Production",
        hasDownPayment: true,
        approved: ["Supply", "Production"]
      })
    ).toBeNull();
  });
});

describe("orderEditBlock", () => {
  it("allows editing before production is authorized", () => {
    expect(
      orderEditBlock({ status: "Confirmed", productionApproved: false })
    ).toBeNull();
  });

  it("freezes an order once production is authorized", () => {
    expect(
      orderEditBlock({ status: "Measured", productionApproved: true })
    ).toBe("frozen");
  });

  it("closes an order past the editable states", () => {
    expect(
      orderEditBlock({ status: "In Production", productionApproved: false })
    ).toBe("status");
    expect(
      orderEditBlock({ status: "Cancelled", productionApproved: false })
    ).toBe("status");
  });
});
