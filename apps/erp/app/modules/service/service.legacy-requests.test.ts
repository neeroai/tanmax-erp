// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { observeLegacyRequests } from "./service.legacy-requests";

const company = crypto.randomUUID();
const sourceRequest = {
  id: crypto.randomUUID(),
  empresa_id: company,
  status: "submitted",
  request_kind: "initial",
  booking_id: null,
  cita_id: null,
  version: 0,
  submitted_at: "2026-12-01T00:00:00Z",
  windows: [
    {
      id: crypto.randomUUID(),
      preferred_slot: '["2027-01-05 09:00+00","2027-01-05 10:00+00")',
      timezone: "UTC",
      rank: 2
    },
    {
      id: crypto.randomUUID(),
      preferred_slot: '["2027-01-04 09:00+00","2027-01-04 10:00+00")',
      timezone: "UTC",
      rank: 1
    }
  ],
  windowCount: [{ count: 2 }]
};
function source(rows: unknown[], count = rows.length) {
  return {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        async range(start: number, end: number) {
          return { data: rows.slice(start, end + 1), count, error: null };
        }
      };
    }
  } as unknown as SupabaseClient;
}

describe("legacy request inventory", () => {
  it("keeps ranked windows and never certifies the unfenced source", async () => {
    const result = await observeLegacyRequests(
      source([sourceRequest]),
      company
    );
    expect(
      result.ok && result.requests[0]?.windows.map((window) => window.rank)
    ).toEqual([1, 2]);
    expect(result.ok && result.windowCount).toBe(2);
    expect(result.ok && result.coverageProven).toBe(false);
  });
  it("accepts empty inventories and cancellations without windows", async () => {
    const empty = await observeLegacyRequests(source([]), company);
    expect(empty.ok && empty.requests).toEqual([]);
    const result = await observeLegacyRequests(
      source([
        {
          ...sourceRequest,
          request_kind: "cancellation",
          windows: [],
          windowCount: [{ count: 0 }]
        }
      ]),
      company
    );
    expect(result.ok && result.windowCount).toBe(0);
  });
  it("refuses foreign companies, incomplete counts, duplicate requests and duplicate windows or ranks", async () => {
    const duplicateWindow = { ...sourceRequest.windows[0], rank: 1 };
    for (const client of [
      source([{ ...sourceRequest, empresa_id: crypto.randomUUID() }]),
      source([sourceRequest], 2),
      source([sourceRequest, sourceRequest]),
      source([{ ...sourceRequest, windowCount: [{ count: 3 }] }]),
      source([
        {
          ...sourceRequest,
          windows: [sourceRequest.windows[0], duplicateWindow]
        }
      ]),
      source([
        {
          ...sourceRequest,
          windows: [
            sourceRequest.windows[1],
            { ...sourceRequest.windows[0], rank: 1 }
          ]
        }
      ])
    ])
      expect(await observeLegacyRequests(client, company)).toEqual({
        ok: false,
        reason: "incomplete"
      });
  });
  it("reads every counted page", async () => {
    const rows = Array.from({ length: 501 }, () => ({
      ...sourceRequest,
      id: crypto.randomUUID(),
      windows: [],
      windowCount: [{ count: 0 }]
    }));
    const result = await observeLegacyRequests(source(rows), company);
    expect(result.ok && result.requests).toHaveLength(501);
  });
});
