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
  role: vi.fn()
}));
vi.mock("@carbon/auth/auth.server", () => ({
  authorize: vi.fn(async () => ({
    client: state.client,
    companyId: "company-a",
    userId: "tech-a"
  }))
}));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: state.role
}));

import { action } from "./visits.$visitId";

const submit = (values: Record<string, string>) => {
  const body = new FormData();
  for (const [key, value] of Object.entries(values)) body.set(key, value);
  return action({
    request: new Request("https://synthetic.invalid", {
      method: "POST",
      body
    }),
    params: { visitId: "visit-a" },
    context: {}
  } as never);
};

const assignedVisit = {
  id: "visit-a",
  companyId: "company-a",
  crewId: "crew-a",
  status: "In Progress",
  arrivedAt: "2027-01-01"
};
let service: ReturnType<typeof database>;
let outcome: { data: unknown; error: unknown };
const setup = (visits: Row[]) => {
  state.client = database({ visits, fieldAction: () => outcome }).client;
};

beforeEach(() => {
  vi.clearAllMocks();
  outcome = { data: true, error: null };
  service = database({ visits: [], fieldAction: () => outcome });
  state.role.mockResolvedValue(service.client);
  setup([assignedVisit]);
});

it("records the assigned crew member's checklist decision", async () => {
  const result = await submit({
    intent: "checklist",
    position: "1",
    checked: "true"
  });
  expect(result.data).toEqual({ ok: true });
  expect(service.calls).toEqual([
    {
      name: "service_visit_field_action",
      args: {
        p_company_id: "company-a",
        p_visit_id: "visit-a",
        p_actor: "tech-a",
        p_action: "checklist",
        p_data: { position: 1, checked: true }
      }
    }
  ]);
});

it("refuses a visit no longer assigned to the crew before using service role", async () => {
  setup([{ ...assignedVisit, crewId: "crew-z" }]);
  const result = await submit({
    intent: "checklist",
    position: "1",
    checked: "true"
  });
  expect(result.data).toEqual({ ok: false, problem: "moved" });
  expect(state.role).not.toHaveBeenCalled();
  expect(service.calls).toEqual([]);
});

it("reports missing evidence instead of claiming the visit was finished", async () => {
  outcome = { error: { message: "VISIT_REQUIREMENTS_PENDING" }, data: null };
  const result = await submit({ intent: "report", step: "finish" });
  expect(result.data).toEqual({ ok: false, problem: "requirementsPending" });
});

it("reports an imported visit's unreconciled historical policy", async () => {
  outcome = {
    error: { message: "VISIT_HISTORICAL_POLICY_PENDING" },
    data: null
  };
  const result = await submit({ intent: "report", step: "finish" });
  expect(result.data).toEqual({
    ok: false,
    problem: "historicalPolicyPending"
  });
});
