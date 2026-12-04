// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it, vi } from "vitest";
import type { ActionFunctionArgs } from "react-router";

const stubs = vi.hoisted(() => ({ cancel: vi.fn(), options: vi.fn(), reschedule: vi.fn() }));
vi.mock("@carbon/auth/auth.server", () => ({
  authorize: async () => ({ api: { service: { cancelServiceVisit: stubs.cancel,
    getCustomerVisitRequestOptions: stubs.options, rescheduleLegacyOfficeVisit: stubs.reschedule } } })
}));

import { action } from "./$visitId.action";

it("passes the cancellation reason and stable command key from the visit form", async () => {
  stubs.cancel.mockResolvedValue({ data: { serviceVisitId: "visit", waits: true }, error: null });
  const form = new FormData();
  form.set("intent", "cancel");
  form.set("reason", "Customer called");
  form.set("idempotencyKey", "office-cancel-key");
  const response = await action({ request: new Request("https://example.invalid/visit", { method: "POST", body: form }), params: { visitId: "visit" } } as unknown as ActionFunctionArgs);
  expect(response).toEqual({ ok: true });
  expect(stubs.cancel).toHaveBeenCalledWith({ serviceVisitId: "visit", reason: "Customer called", idempotencyKey: "office-cancel-key" });
});

it("preserves exact configured instants, resources and version from the office form", async () => {
  const resource = "a762411d-71c4-49b2-b1c9-309a2d152391";
  const booking = "b762411d-71c4-49b2-b1c9-309a2d152391";
  stubs.options.mockResolvedValue({ data: { configuration: { timezone: "America/Mexico_City", morningStart: "09:00:00", morningEnd: "10:00:00",
    afternoonStart: "10:00:00", afternoonEnd: "11:00:00", dayStart: "09:00:00", dayEnd: "11:00:00" } }, error: null });
  stubs.reschedule.mockResolvedValue({ data: { visitId: "replacement" }, error: null });
  const form = new FormData();
  for (const [key, value] of Object.entries({ intent: "office-reschedule", bookingId: booking, expectedBookingVersion: "3",
    idempotencyKey: "office-move-key", requiredDate: "2027-01-05", slot: "Morning", holdExpiresAt: "2027-01-03T15:00",
    "resourceIds[0]": resource, primaryResourceId: resource, reason: "New date" })) form.set(key, value);
  await expect(action({ request: new Request("https://example.invalid/visit", { method: "POST", body: form }), params: { visitId: "visit" } } as unknown as ActionFunctionArgs))
    .rejects.toMatchObject({ status: 302 });
  expect(stubs.reschedule).toHaveBeenCalledWith(expect.objectContaining({ serviceVisitId: "visit", bookingId: booking,
    expectedBookingVersion: 3, startsAt: "2027-01-05T15:00:00.000Z", endsAt: "2027-01-05T16:00:00.000Z",
    holdExpiresAt: "2027-01-03T21:00:00.000Z", resourceIds: [resource], reason: "New date" }));
});
