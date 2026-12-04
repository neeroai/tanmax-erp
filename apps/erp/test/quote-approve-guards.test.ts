// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-D2 / COT-E4: the approve blockers and the discard guard, through the
// real service functions. No email is sent and nothing is finalized.

import { describe, expect, it, vi } from "vitest";

vi.mock("@carbon/lib/workflows", () => ({ raiseMoment: vi.fn() }));

import { createServiceContext } from "@carbon/api/service-fn.server";
import "../app/modules/sales/sales.service";
import {
  finalizeAndSendQuote,
  setQuoteStatus
} from "../app/modules/sales/sales.server";
import { filteringSupabase } from "./filtering-supabase-fake";
import { pageClaims } from "./page-claims";

const grant = {
  "sales.quotes": {
    view: ["company-1"],
    create: ["company-1"],
    update: ["company-1"],
    delete: ["company-1"]
  }
};

function world(tables: Record<string, any[]>) {
  const fake = filteringSupabase(
    {
      quote: [
        {
          id: "quote-1",
          companyId: "company-1",
          quoteId: "COT-001001",
          revisionId: 0,
          status: "Draft",
          opportunityId: "opp-1"
        }
      ],
      ...tables
    },
    { unscoped: ["quoteLinePrice"] }
  );
  const unreachable = () => {
    throw new Error("must not be reached");
  };
  const ctx = createServiceContext({
    actor: {
      type: "user",
      userId: "user-1",
      role: "employee",
      permissions: pageClaims(grant)
    },
    company: { id: "company-1", groupId: "group-1" },
    caller: fake.client,
    system: (() => fake.client) as never,
    pg: unreachable,
    kv: unreachable
  });
  return { ctx, writes: fake.writes };
}

const line = (over: Record<string, unknown> = {}) => ({
  id: "line-1",
  quoteId: "quote-1",
  companyId: "company-1",
  sortOrder: 1,
  status: "Not Started",
  quantity: [2],
  ...over
});
const price = (unitPrice: number | null) => ({
  quoteLineId: "line-1",
  quoteId: "quote-1",
  companyId: "company-1",
  unitPrice
});

describe("finalizeAndSendQuote: approve blockers", () => {
  it("refuses a quote with no lines and writes nothing", async () => {
    const { ctx, writes } = world({ quoteLine: [], quoteLinePrice: [] });
    const result = await finalizeAndSendQuote(ctx, { quoteId: "quote-1" });
    expect(result.error?.message).toMatch(/no partidas/i);
    expect(writes).toEqual([]);
  });

  it("refuses a line priced 0 and a line with no quantity", async () => {
    for (const [lines, prices, expected] of [
      [[line()], [price(0)], /price/i],
      [[line()], [], /price/i],
      [[line({ quantity: [] })], [price(10)], /quantity/i]
    ] as const) {
      const { ctx, writes } = world({
        quoteLine: [...lines],
        quoteLinePrice: [...prices]
      });
      const result = await finalizeAndSendQuote(ctx, { quoteId: "quote-1" });
      expect(result.error?.message).toMatch(expected);
      expect(writes).toEqual([]);
    }
  });
});

describe("setQuoteStatus: discard guard", () => {
  const request = {
    quoteId: "quote-1",
    status: "Discard Requested" as const,
    reason: "duplicada"
  };

  it("refuses Discard Requested and Cancelled with a living order", async () => {
    for (const status of ["Discard Requested", "Cancelled"] as const) {
      const { ctx, writes } = world({
        salesOrder: [
          { id: "so-1", companyId: "company-1", opportunityId: "opp-1", status: "Confirmed" }
        ]
      });
      const result = await setQuoteStatus(ctx, { ...request, status });
      expect(result.error?.message).toMatch(/living order/i);
      expect(writes).toEqual([]);
    }
  });

  it("allows it when the only order is Cancelled", async () => {
    const { ctx, writes } = world({
      salesOrder: [
        { id: "so-1", companyId: "company-1", opportunityId: "opp-1", status: "Cancelled" }
      ]
    });
    const result = await setQuoteStatus(ctx, request);
    expect(result.error).toBeNull();
    expect(writes.find((w) => w.table === "quote")?.value.status).toBe(
      "Discard Requested"
    );
  });
});
