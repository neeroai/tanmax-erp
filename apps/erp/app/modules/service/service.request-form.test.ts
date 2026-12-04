// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { validator } from "@carbon/form";
import { describe, expect, it } from "vitest";
import {
  requestSlotInstants,
  requestWallTimeInstant,
  scheduleVisitRequestFormValidator
} from "./service.visits";

const configuration = {
  timezone: "America/Mexico_City",
  morningStart: "09:00:00",
  morningEnd: "10:00:00",
  afternoonStart: "10:00:00",
  afternoonEnd: "11:00:00",
  dayStart: "09:00:00",
  dayEnd: "11:00:00"
};

describe("request slot instants", () => {
  it("uses the configured company zone and exact boundaries", () => {
    expect(requestSlotInstants("2027-01-04", "Morning", configuration)).toEqual(
      {
        startsAt: "2027-01-04T15:00:00.000Z",
        endsAt: "2027-01-04T16:00:00.000Z"
      }
    );
  });
  it("validates Carbon multi-select fields and requires a selected primary resource", async () => {
    const form = new FormData();
    const id = "a762411d-71c4-49b2-b1c9-309a2d152391";
    for (const [key, value] of Object.entries({
      intent: "schedule",
      expectedVersion: "0",
      idempotencyKey: "request-key",
      requiredDate: "2027-01-04",
      slot: "Morning",
      holdExpiresAt: "2027-01-03T15:00",
      primaryResourceId: id,
      title: "Service",
      "resourceIds[0]": id
    }))
      form.set(key, value);
    const valid = await validator(scheduleVisitRequestFormValidator).validate(
      form
    );
    expect(valid.error).toBeUndefined();
    expect(valid.data?.resourceIds).toEqual([id]);
    form.set("primaryResourceId", "b762411d-71c4-49b2-b1c9-309a2d152391");
    expect(
      (await validator(scheduleVisitRequestFormValidator).validate(form)).error
    ).toBeDefined();
  });
  it("rejects nonexistent or ambiguous wall-clock boundaries", () => {
    const dst = {
      ...configuration,
      timezone: "America/New_York",
      morningStart: "02:30:00",
      morningEnd: "03:30:00"
    };
    expect(requestSlotInstants("2027-03-14", "Morning", dst)).toBeNull();
    expect(
      requestSlotInstants("2027-11-07", "Morning", {
        ...dst,
        morningStart: "01:30:00",
        morningEnd: "02:30:00"
      })
    ).toBeNull();
    expect(requestSlotInstants("bad", "Morning", configuration)).toBeNull();
    expect(
      requestWallTimeInstant("2027-03-14T02:30", "America/New_York")
    ).toBeNull();
    expect(
      requestWallTimeInstant("2027-11-07T01:30", "America/New_York")
    ).toBeNull();
    expect(
      requestWallTimeInstant("2027-01-04T09:30", "America/Mexico_City")
    ).toBe("2027-01-04T15:30:00.000Z");
  });
});
