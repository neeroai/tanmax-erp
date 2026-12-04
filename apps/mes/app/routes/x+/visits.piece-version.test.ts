// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

// An in-memory database behind the client: the crew's visit is a row the
// route's filters must match, and every field action the route sends is kept.
function database(options: {
  visits: Row[];
  fieldAction: () => { data: unknown; error: unknown };
}) {
  const calls: Array<{ name: string; args: Row }> = [];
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
      return Promise.resolve(options.fieldAction());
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
          const rows = table === "serviceVisit" ? options.visits : [];
          const found = rows.filter(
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
  return { client, calls };
}

const state = vi.hoisted(() => ({
  client: null as unknown,
  role: null as unknown
}));
vi.mock("@carbon/auth/auth.server", () => ({
  authorize: vi.fn(async () => ({
    client: state.client,
    companyId: "company-a",
    userId: "tech-a"
  }))
}));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: vi.fn(async () => state.role)
}));
import { action } from "./visits.$visitId";

const submit = (version?: string) => {
  const body = new FormData();
  body.set("intent", "removePiece");
  body.set("pieceId", "piece-a");
  if (version !== undefined) body.set("expectedVersion", version);
  return action({
    request: new Request("https://synthetic.invalid", { method: "POST", body }),
    params: { visitId: "visit-a" },
    context: {}
  } as never);
};
let service: ReturnType<typeof database>;
let removal: { data: unknown; error: unknown };
beforeEach(() => {
  removal = { data: true, error: null };
  state.client = database({
    visits: [
      {
        id: "visit-a",
        companyId: "company-a",
        crewId: "crew-a",
        status: "In Progress"
      }
    ],
    fieldAction: () => removal
  }).client;
  service = database({ visits: [], fieldAction: () => removal });
  state.role = service.client;
});
it("deletes only the version seen by the crew member", async () => {
  expect((await submit("3")).data).toEqual({ ok: true });
  expect(service.calls).toEqual([
    {
      name: "service_visit_field_action",
      args: {
        p_company_id: "company-a",
        p_visit_id: "visit-a",
        p_actor: "tech-a",
        p_action: "removePiece",
        p_data: { pieceId: "piece-a", expectedVersion: 3 }
      }
    }
  ]);
});
it("reports a stale or removed piece", async () => {
  removal = { data: false, error: null };
  expect((await submit("3")).data).toEqual({
    ok: false,
    problem: "pieceChanged"
  });
});
it("refuses missing and empty versions", async () => {
  expect((await submit()).data).toEqual({ ok: false, problem: "invalid" });
  expect((await submit("")).data).toEqual({ ok: false, problem: "invalid" });
  expect(service.calls).toEqual([]);
});
