// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ authorize: vi.fn(), ruleResult: { data: [] as unknown[], error: null as unknown } }));
vi.mock("@lingui/core/macro", async (original) => ({
  ...await original<typeof import("@lingui/core/macro")>(),
  msg: (descriptor: unknown) => descriptor
}));
vi.mock("@carbon/auth/auth.server", () => ({ authorize: state.authorize }));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: () => ({
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        order: vi.fn()
      };
      query.order.mockImplementationOnce(() => query).mockImplementationOnce(async () => state.ruleResult);
      return query;
    }
  })
}));
vi.mock("@carbon/database", async (original) => ({
  ...await original<typeof import("@carbon/database")>(),
  getCompanyTimeZone: async () => "UTC"
}));

import { loader } from "../app/routes/x+/service-visit+/new";

beforeEach(() => {
  state.ruleResult = { data: [], error: null };
  state.authorize.mockReset().mockResolvedValue({
    companyId: "c1", client: {}, api: { service: {
      getServiceVisitTypes: async () => ({ data: [], error: null }),
      getCrews: async () => ({ data: [], error: null })
    } }
  });
});

it.each([
  ["active rule", [{ enabled: true, documentType: "serviceVisit" }], null, true],
  ["no rule", [], null, false],
  ["failed rule read", [], { message: "offline" }, true]
])("reflects the writer's authorization requirement for %s", async (_label, rules, error, expected) => {
  state.ruleResult = { data: rules, error };
  const result = await loader({ request: new Request("https://synthetic.invalid"), params: {}, context: {} } as never);
  expect(result.needsAuthorization).toBe(expected);
  expect(state.authorize).toHaveBeenCalledWith(expect.any(Request), { "service.visits": "Create" });
});
