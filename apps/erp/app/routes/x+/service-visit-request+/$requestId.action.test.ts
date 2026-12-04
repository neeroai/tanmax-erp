// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { validator } from "@carbon/form";
import { describe, expect, it } from "vitest";
import {
  requestScheduleInput,
  scheduleVisitRequestFormValidator
} from "~/modules/service/service.visits";

const configuration = {
  timezone: "America/Mexico_City",
  morningStart: "09:00:00",
  morningEnd: "10:00:00",
  afternoonStart: "10:00:00",
  afternoonEnd: "11:00:00",
  dayStart: "09:00:00",
  dayEnd: "11:00:00"
};
const first = "a762411d-71c4-49b2-b1c9-309a2d152391";
const second = "b762411d-71c4-49b2-b1c9-309a2d152391";

function submittedForm(primary = second) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    intent: "schedule",
    expectedVersion: "2",
    idempotencyKey: "request-key",
    requiredDate: "2027-01-04",
    slot: "Morning",
    holdExpiresAt: "2027-01-03T15:00",
    title: "Service",
    "resourceIds[0]": first,
    "resourceIds[1]": second,
    primaryResourceId: primary
  }))
    form.set(key, value);
  return form;
}

describe("request scheduling input", () => {
  it("parses real FormData with Carbon's indexed field names and constructs the service input", async () => {
    const parsed = await validator(scheduleVisitRequestFormValidator).validate(
      submittedForm()
    );
    expect(parsed.error).toBeUndefined();
    if (!parsed.data) throw new Error("Expected valid form");
    expect(
      requestScheduleInput("request", parsed.data, configuration, {
        salesOrderId: null,
        quoteId: null
      })
    ).toMatchObject({
      requestId: "request",
      expectedVersion: 2,
      resourceIds: [second, first],
      startsAt: "2027-01-04T15:00:00.000Z",
      endsAt: "2027-01-04T16:00:00.000Z",
      holdExpiresAt: "2027-01-03T21:00:00.000Z",
      timezone: "America/Mexico_City"
    });
  });
  it("refuses a primary resource not in the selection", async () => {
    const invalid = await validator(scheduleVisitRequestFormValidator).validate(
      submittedForm("c762411d-71c4-49b2-b1c9-309a2d152391")
    );
    expect(invalid.error).toBeDefined();
  });
});
