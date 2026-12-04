// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { holdsGate } from "@carbon/database/access";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pageClaims } from "./page-claims";

const state = vi.hoisted(() => ({ authorize: vi.fn(), timezone: vi.fn() }));
vi.mock("@carbon/auth/auth.server", () => ({ authorize: state.authorize }));
vi.mock("@lingui/core/macro", () => ({ msg: (value: unknown) => value }));
vi.mock("@carbon/database", async (original) => ({
  ...(await original<typeof import("@carbon/database")>()),
  getCompanyTimeZone: state.timezone
}));

import { loader } from "../app/routes/x+/service-jobs+/schedule";
import { SERVICE_AGENDA_GATE } from "../app/modules/service/schedule-access";

const grant = { view: ["company"], create: [], update: [], delete: [] };
const success = (data: unknown) => ({ data, error: null });
const invoke = (query = "") => loader({
  request: new Request(`https://synthetic.invalid/x/service-jobs/schedule${query}`),
  params: {}, context: {}
} as never);

function setup(visits: boolean, schedule: boolean) {
  const permissions = pageClaims({
    ...(visits ? { "service.visits": grant } : {}),
    ...(schedule ? { "service.schedule": grant } : {})
  });
  const service = {
    getServiceVisits: vi.fn().mockResolvedValue(success({ rows: [{ id: "visit" }] })),
    getCrews: vi.fn().mockResolvedValue(success([])),
    getCrewMembers: vi.fn().mockResolvedValue(success([])),
    getOrdersToInstall: vi.fn().mockResolvedValue(success([])),
    getServiceJobAssignmentsRange: vi.fn().mockResolvedValue(success([]))
  };
  state.authorize.mockImplementation(async (_request, gate) => {
    if (!holdsGate(permissions, gate, "company")) throw new Response("Forbidden", { status: 403 });
    return { api: { service }, client: {}, companyId: "company", userId: "user", permissions };
  });
  return service;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.timezone.mockResolvedValue("UTC");
});

describe("the shared schedule and visit agenda", () => {
  it("admits either page permission and denies unrelated users", () => {
    for (const [visits, schedule, expected] of [[true, false, true], [false, true, true], [true, true, true], [false, false, false]] as const) {
      const permissions = pageClaims({ ...(visits ? { "service.visits": grant } : {}), ...(schedule ? { "service.schedule": grant } : {}) });
      expect(holdsGate(permissions, SERVICE_AGENDA_GATE, "company")).toBe(expected);
      expect(holdsGate(permissions, SERVICE_AGENDA_GATE, "another-company")).toBe(false);
    }
  });

  it("opens the visits agenda without crews or querying protected job assignments", async () => {
    const service = setup(true, false);
    const data = await invoke();
    expect(data).toMatchObject({ view: "week", visits: [{ id: "visit" }], crews: [], jobs: [] });
    expect(service.getServiceJobAssignmentsRange).not.toHaveBeenCalled();
    expect(state.authorize).toHaveBeenCalledWith(expect.any(Request), SERVICE_AGENDA_GATE);
  });

  it("refuses the technician view to a visits-only user", async () => {
    const service = setup(true, false);
    await expect(invoke("?view=technicians")).rejects.toMatchObject({ status: 403 });
    expect(service.getServiceJobAssignmentsRange).not.toHaveBeenCalled();
  });

  it("loads job assignments when both permissions are held", async () => {
    const service = setup(true, true);
    await expect(invoke("?view=month&date=2027-02-15")).resolves.toMatchObject({ view: "month" });
    expect(service.getServiceJobAssignmentsRange).toHaveBeenCalledOnce();
  });

  it("refuses a user without either permission", async () => {
    const service = setup(false, false);
    await expect(invoke()).rejects.toMatchObject({ status: 403 });
    expect(service.getServiceVisits).not.toHaveBeenCalled();
  });
});
