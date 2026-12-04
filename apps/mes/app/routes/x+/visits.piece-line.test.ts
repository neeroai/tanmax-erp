// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

// An in-memory database behind the client: the crew's visit and the order
// lines are rows the route's filters must match; the filters of each read and
// every field action the route sends are kept.
function database(tables: Record<string, Row[]>) {
  const calls: Array<{ name: string; args: Row }> = [];
  const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const client = {
    rpc(name: string, args: Row) {
      calls.push({ name, args });
      if (name === "service_visit_my_crew_ids") {
        const builder = {
          order: () => builder,
          range: async () => ({ data: [{ crewId: "crew-a" }], error: null })
        };
        return builder;
      }
      return Promise.resolve({ data: true, error: null });
    },
    from(table: string) {
      const equal: Array<[string, unknown]> = [];
      const among: Array<[string, unknown[]]> = [];
      const query = {
        select: () => query,
        eq(column: string, value: unknown) {
          equal.push([column, value]);
          return query;
        },
        in(column: string, values: unknown[]) {
          among.push([column, values]);
          return query;
        },
        async maybeSingle() {
          reads.push({ table, filters: equal });
          const found = (tables[table] ?? []).filter(
            (row) =>
              equal.every(([column, value]) => row[column] === value) &&
              among.every(([column, values]) => values.includes(row[column]))
          );
          return { data: found[0] ?? null, error: null };
        }
      };
      return query;
    }
  };
  return { client, calls, reads };
}

const state = vi.hoisted(() => ({
  permitted: vi.fn(),
  client: null as unknown,
  role: null as unknown
}));
vi.mock("@carbon/auth/auth.server", () => ({
  authorize: vi.fn(async () => ({
    client: state.client,
    companyId: "company-a",
    userId: "tech-a",
    permissions: {}
  }))
}));
vi.mock("@carbon/database/access", () => ({ holdsGate: state.permitted }));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: vi.fn(async () => state.role)
}));
import { action } from "./visits.$visitId";

const submit = (line?: string) => {
  const body = new FormData();
  for (const [key, value] of Object.entries({
    intent: "piece",
    label: "Window",
    width: "1",
    height: "2",
    ...(line === undefined ? {} : { salesOrderLineId: line })
  }))
    body.set(key, value);
  return action({
    request: new Request("https://synthetic.invalid", { method: "POST", body }),
    params: { visitId: "visit-a" },
    context: {}
  } as never);
};

const pieces = (service: ReturnType<typeof database>) =>
  service.calls.filter((call) => call.args.p_action === "piece");
let caller: ReturnType<typeof database>;
let service: ReturnType<typeof database>;

beforeEach(() => {
  vi.clearAllMocks();
  caller = database({
    serviceVisit: [
      {
        id: "visit-a",
        companyId: "company-a",
        crewId: "crew-a",
        status: "In Progress",
        salesOrderId: "order-a"
      }
    ],
    salesOrderLine: [
      { id: "line-a", companyId: "company-a", salesOrderId: "order-a" },
      { id: "line-b", companyId: "company-a", salesOrderId: "order-b" }
    ]
  });
  service = database({});
  state.client = caller.client;
  state.role = service.client;
  state.permitted.mockReturnValue(true);
});

it("links only a visible line belonging to the visit order", async () => {
  expect((await submit("line-a")).data).toEqual({ ok: true });
  expect(
    caller.reads.find((read) => read.table === "salesOrderLine")?.filters
  ).toEqual([
    ["id", "line-a"],
    ["companyId", "company-a"],
    ["salesOrderId", "order-a"]
  ]);
  expect(pieces(service)).toEqual([
    {
      name: "service_visit_field_action",
      args: expect.objectContaining({
        p_company_id: "company-a",
        p_visit_id: "visit-a",
        p_action: "piece",
        p_data: expect.objectContaining({ salesOrderLineId: "line-a" })
      })
    }
  ]);
});
it("refuses a line without the sales view permission", async () => {
  state.permitted.mockReturnValue(false);
  expect((await submit("line-a")).data).toEqual({
    ok: false,
    problem: "invalid"
  });
  expect(
    caller.reads.filter((read) => read.table === "salesOrderLine")
  ).toEqual([]);
  expect(pieces(service)).toEqual([]);
});
it("refuses a line hidden by RLS or belonging to another order", async () => {
  expect((await submit("line-b")).data).toEqual({
    ok: false,
    problem: "invalid"
  });
  expect(pieces(service)).toEqual([]);
});
it("allows an unlinked piece without sales access", async () => {
  state.permitted.mockReturnValue(false);
  expect((await submit()).data).toEqual({ ok: true });
  expect(
    caller.reads.filter((read) => read.table === "salesOrderLine")
  ).toEqual([]);
  expect(pieces(service)).toEqual([
    {
      name: "service_visit_field_action",
      args: expect.objectContaining({
        p_data: expect.objectContaining({ salesOrderLineId: null })
      })
    }
  ]);
});
