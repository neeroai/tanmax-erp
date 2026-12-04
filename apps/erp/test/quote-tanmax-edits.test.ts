// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-E3 / COT-E11 / COT-A8 / COT-A10 / COT-B10: the discard reason and the
// line fields, through the real service functions.

import { describe, expect, it, vi } from "vitest";

vi.mock("@carbon/lib/workflows", () => ({ raiseMoment: vi.fn() }));

import { createServiceContext } from "@carbon/api/service-fn.server";
import "../app/modules/sales/sales.service";
import {
  setQuoteStatus,
  updateQuoteLineFields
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

function world(quote: Record<string, unknown> = {}) {
  const fake = filteringSupabase({
    quote: [
      {
        id: "quote-1",
        companyId: "company-1",
        quoteId: "COT-001001",
        revisionId: 0,
        status: "Draft",
        customFields: { proyecto: "Torre", origen: "sae" },
        ...quote
      }
    ],
    quoteLine: [
      {
        id: "line-1",
        quoteId: "quote-1",
        companyId: "company-1",
        customFields: { origen: "manual" }
      }
    ]
  });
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

describe("setQuoteStatus: Discard Requested", () => {
  it("refuses it without a reason, and writes nothing", async () => {
    for (const reason of [undefined, "", "   "]) {
      const { ctx, writes } = world({ status: "Sent" });
      const result = await setQuoteStatus(ctx, {
        quoteId: "quote-1",
        status: "Discard Requested",
        reason
      });
      expect(result.error?.message).toMatch(/reason/i);
      expect(writes).toEqual([]);
    }
  });

  it("stores reason, author and time in customFields.descarte and keeps the rest", async () => {
    const { ctx, writes } = world({ status: "Sent" });
    const result = await setQuoteStatus(ctx, {
      quoteId: "quote-1",
      status: "Discard Requested",
      reason: "  duplicada  "
    });
    expect(result.error).toBeNull();
    const update = writes.find((w) => w.table === "quote");
    expect(update?.value.status).toBe("Discard Requested");
    expect(update?.value.customFields).toMatchObject({
      proyecto: "Torre",
      origen: "sae",
      descarte: { motivo: "duplicada", por: "user-1" }
    });
    expect(typeof update?.value.customFields.descarte.en).toBe("string");
  });

  it("refuses it on a replaced revision", async () => {
    const fake = filteringSupabase({
      // The fake does not sort: the newest revision is listed first.
      quote: [
        {
          id: "quote-2",
          companyId: "company-1",
          quoteId: "COT-001001",
          revisionId: 1,
          status: "Draft"
        },
        {
          id: "quote-1",
          companyId: "company-1",
          quoteId: "COT-001001",
          revisionId: 0,
          status: "Sent"
        }
      ]
    });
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
      pg: (() => ({})) as never,
      kv: (() => ({})) as never
    });
    const result = await setQuoteStatus(ctx, {
      quoteId: "quote-1",
      status: "Discard Requested",
      reason: "duplicada"
    });
    expect(result.error?.message).toMatch(/replaced/i);
    expect(fake.writes).toEqual([]);
  });

  it("leaves other status changes without a reason alone", async () => {
    const { ctx, writes } = world({ status: "Approved" });
    const result = await setQuoteStatus(ctx, {
      quoteId: "quote-1",
      status: "Draft"
    });
    expect(result.error).toBeNull();
    expect(writes.find((w) => w.table === "quote")?.value.customFields).toBe(
      undefined
    );
  });
});

describe("updateQuoteLineFields", () => {
  const edit = { quoteId: "quote-1", lineId: "line-1", zona: "Recámaras" };

  // Writing and keeping origen: test/database/quote-line-fields.test.ts.
  it("refuses a quote that is not editable", async () => {
    for (const status of ["Approved", "Sent", "Discard Requested", "Ordered"]) {
      const { ctx, writes } = world({ status });
      const result = await updateQuoteLineFields(ctx, edit);
      expect(result.error).not.toBeNull();
      expect(writes).toEqual([]);
    }
  });
});
