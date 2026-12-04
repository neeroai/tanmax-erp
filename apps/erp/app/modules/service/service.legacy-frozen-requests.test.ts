// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import {
  scanFrozenLegacyRequests,
  type FrozenLegacyRequest
} from "./service.legacy-frozen-requests";

const company = crypto.randomUUID();
const request = (id = crypto.randomUUID()): FrozenLegacyRequest => ({
  id,
  source: "customer",
  source_ref: null,
  requester_kind: "customer",
  requester_id: "synthetic",
  empresa_id: company,
  obra_id: crypto.randomUUID(),
  contacto_id: null,
  pedido_id: null,
  cotizacion_id: null,
  tipo_code: "servicio",
  description: "synthetic",
  context: {},
  status: "submitted",
  cita_id: null,
  reason: null,
  idempotency_key: crypto.randomUUID(),
  version: 0,
  submitted_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
  request_kind: "initial",
  booking_id: null,
  windows: [],
  events: []
});
function source(
  rows: FrozenLegacyRequest[],
  change?: (page: Record<string, unknown>, after: string | null) => void,
  maxLimit = 100
) {
  const sorted = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  return {
    rpc(_name: string, input: { p_after: string | null; p_limit: number }) {
      return {
        async abortSignal() {
          if (input.p_limit > maxLimit)
            return { data: null, error: { code: "54000" } };
          const candidates = sorted.filter(
            (row) => input.p_after === null || row.id > input.p_after
          );
          const pageRows = candidates.slice(0, input.p_limit);
          const page: Record<string, unknown> = {
            total: sorted.length,
            rows: pageRows,
            next_after:
              candidates.length > input.p_limit
                ? pageRows[pageRows.length - 1]?.id
                : null,
            source_fenced: true
          };
          change?.(page, input.p_after);
          return { data: page, error: null };
        }
      };
    }
  } as unknown as SupabaseClient;
}

it("scans all counted source pages without certifying cutover", async () => {
  const rows = Array.from({ length: 101 }, () => request());
  const staged: string[] = [];
  const result = await scanFrozenLegacyRequests(
    source(rows),
    "company",
    company,
    async (page) => {
      staged.push(...page.map((r) => r.id));
    }
  );
  expect(result).toEqual({ ok: true, count: 101, coverageProven: false });
  expect(staged).toHaveLength(101);
});

it("reduces the page size rather than dropping oversized pages", async () => {
  const staged: string[] = [];
  expect(
    await scanFrozenLegacyRequests(
      source([request(), request()], undefined, 1),
      "company",
      company,
      async (page) => {
        staged.push(...page.map((row) => row.id));
      }
    )
  ).toEqual({ ok: true, count: 2, coverageProven: false });
  expect(staged).toHaveLength(2);
  let stagedOversized = false;
  expect(
    await scanFrozenLegacyRequests(
      source([request()], undefined, 0),
      "company",
      company,
      async () => {
        stagedOversized = true;
      }
    )
  ).toEqual({ ok: false, reason: "unavailable" });
  expect(stagedOversized).toBe(false);
});

it("rejects incomplete pages, scope mismatches, duplicate evidence and false fence claims", async () => {
  const first = request(),
    other = request();
  const duplicateWindow = {
    id: crypto.randomUUID(),
    starts_at: "2027-01-05T09:00:00Z",
    ends_at: "2027-01-05T10:00:00Z",
    timezone: "UTC",
    rank: 1,
    created_at: "2026-12-01T00:00:00Z"
  };
  const cases = [
    source([first], (page) => {
      page.total = 2;
    }),
    source([{ ...first, empresa_id: crypto.randomUUID() }]),
    source([
      { ...first, windows: [duplicateWindow, { ...duplicateWindow, rank: 2 }] }
    ]),
    source([
      { ...first, windows: [duplicateWindow] },
      { ...other, windows: [duplicateWindow] }
    ]),
    source([first], (page) => {
      page.source_fenced = false;
    }),
    source([first], (page) => {
      page.next_after = first.id;
    })
  ];
  for (const legacy of cases) {
    let called = false;
    expect(
      await scanFrozenLegacyRequests(legacy, "company", company, async () => {
        called = true;
      })
    ).toEqual({ ok: false, reason: "incomplete" });
    expect(called).toBe(false);
  }
});

it("stops when staging fails and leaves completion uncertified", async () => {
  expect(
    await scanFrozenLegacyRequests(
      source([request()]),
      "company",
      company,
      async () => {
        throw new Error("synthetic failure");
      }
    )
  ).toEqual({ ok: false, reason: "unavailable" });
});
