// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ mark: vi.fn() }));
vi.mock("@carbon/auth/auth.server", () => ({
  authorize: vi.fn(async () => ({ api: { service: { markServiceVisitChecklist: state.mark } } }))
}));

import { action } from "../app/routes/x+/service-visit+/$visitId.action";

const submit = (position: string, checked: string) => {
  const body = new FormData();
  body.set("intent", "checklist");
  body.set("position", position);
  body.set("checked", checked);
  return action({ request: new Request("https://synthetic.invalid", { method: "POST", body }), params: { visitId: "visit-a" }, context: {} } as never);
};

beforeEach(() => {
  state.mark.mockReset();
  state.mark.mockResolvedValue({ data: null, error: null });
});

it("routes a checklist update to the office operation", async () => {
  expect(await submit("2", "true")).toEqual({ ok: true });
  expect(state.mark).toHaveBeenCalledWith({ serviceVisitId: "visit-a", position: 2, checked: true });
});

it("refuses an invalid checklist position before writing", async () => {
  expect(await submit("30", "true")).toMatchObject({ ok: false });
  expect(state.mark).not.toHaveBeenCalled();
});
