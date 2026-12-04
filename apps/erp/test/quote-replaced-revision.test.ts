// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-D7: a replaced revision is never answered by the customer's share link,
// nor moved, through the real service functions.

import { describe, expect, it, vi } from "vitest";

vi.mock("@carbon/lib/workflows", () => ({ raiseMoment: vi.fn() }));

import { createServiceContext } from "@carbon/api/service-fn.server";
import "../app/modules/sales/sales.service";
import {
  acceptDigitalQuote,
  rejectDigitalQuote
} from "../app/modules/sales/sales.server";

// `single` reads the quote answered (revision 0); `maybeSingle` the newest one.
function system(newestRevision: number) {
  const reply = (data: unknown) => {
    const chain: Record<string, any> = {};
    for (const method of ["select", "eq", "order", "limit"]) {
      chain[method] = () => chain;
    }
    chain.single = async () => ({ data, error: null });
    chain.maybeSingle = async () => ({
      data: { revisionId: newestRevision },
      error: null
    });
    return chain;
  };
  return {
    from: () =>
      reply({
        id: "quote-1",
        quoteId: "COT-001001",
        revisionId: 0,
        status: "Sent"
      })
  } as any;
}

const shareLink = (newestRevision: number) =>
  createServiceContext({
    actor: { type: "system", onBehalfOf: "user-1" },
    company: { id: "company-1", groupId: "group-1" },
    caller: system(newestRevision),
    system: () => system(newestRevision),
    pg: () => ({}) as any,
    kv: () => ({}) as any
  });

const accept = (newestRevision: number) =>
  acceptDigitalQuote(shareLink(newestRevision), {
    quoteId: "quote-1",
    selectedLines: {},
    acceptedBy: "Ada",
    acceptedByEmail: "ada@example.com"
  });

describe("answering a replaced revision", () => {
  it("refuses to accept it", async () => {
    expect((await accept(1)).error?.message).toBe(
      "This quote is no longer available for a response."
    );
  });

  it("refuses to reject it", async () => {
    const result = await rejectDigitalQuote(shareLink(1), {
      quoteId: "quote-1",
      rejectedBy: "Ada",
      rejectedByEmail: "ada@example.com"
    } as never);
    expect(result.error?.message).toBe(
      "This quote is no longer available for a response."
    );
  });

  it("goes past the check on the newest revision", async () => {
    expect((await accept(0)).error?.message).toBe(
      "Select at least one item to accept the quote."
    );
  });
});
