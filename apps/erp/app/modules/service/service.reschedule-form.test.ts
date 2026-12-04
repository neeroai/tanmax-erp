// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { validator } from "@carbon/form";
import { expect, it } from "vitest";
import { scheduleVisitRequestFormValidator } from "./service.visits";

it("retains the booking version displayed when the reschedule form was opened", async () => {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    intent: "schedule",
    expectedVersion: "2",
    expectedBookingVersion: "0",
    idempotencyKey: "request-key",
    requiredDate: "2027-01-04",
    slot: "Morning",
    holdExpiresAt: "2027-01-03T15:00",
    title: "Service",
    "resourceIds[0]": "a762411d-71c4-49b2-b1c9-309a2d152391",
    primaryResourceId: "a762411d-71c4-49b2-b1c9-309a2d152391"
  }))
    form.set(key, value);
  const parsed = await validator(scheduleVisitRequestFormValidator).validate(
    form
  );
  expect(parsed.error).toBeUndefined();
  expect(parsed.data?.expectedBookingVersion).toBe(0);
});
