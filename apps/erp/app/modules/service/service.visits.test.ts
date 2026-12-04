// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  daysBehind,
  isVisitDay,
  nextVisitDay,
  orderLabel,
  serviceVisitValidator,
  slotFor,
  visitActions,
  visitFailure,
  visitQueue,
  visitRefusalCode,
  waitsForInstallation
} from "./service.visits";

describe("service visits", () => {
  it("runs Monday to Friday", () => {
    expect(isVisitDay("2027-01-04")).toBe(true);
    expect(isVisitDay("2027-01-08")).toBe(true);
    expect(isVisitDay("2027-01-09")).toBe(false);
    expect(isVisitDay("2027-01-10")).toBe(false);
  });

  it("gives a whole-day type the day", () => {
    expect(slotFor(true, "Morning")).toBe("Day");
    expect(slotFor(false, "Morning")).toBe("Morning");
  });

  it("reads the rule a database message names, and nothing else", () => {
    expect(visitRefusalCode("VISIT_CLOSED: a closed visit")).toBe(
      "VISIT_CLOSED"
    );
    expect(
      visitRefusalCode(
        'violates unique constraint "serviceVisit_crew_morning_key"'
      )
    ).toBe("serviceVisit_crew_morning_key");
    expect(visitRefusalCode("connection refused")).toBeNull();
  });

  it("needs a customer and a site", () => {
    const visit = {
      visitTypeId: "t",
      customerId: "c",
      customerLocationId: "l",
      visitDate: "2027-01-04",
      slot: "Morning"
    };
    expect(serviceVisitValidator.safeParse(visit).success).toBe(true);
    expect(
      serviceVisitValidator.safeParse({ ...visit, customerLocationId: "" })
        .success
    ).toBe(false);
    expect(
      serviceVisitValidator.safeParse({ ...visit, visitDate: "2027-01-09" })
        .success
    ).toBe(false);
  });

  it("only offers rescheduling on visits that were not done", () => {
    for (const status of ["Completed", "Cancelled"])
      expect(visitActions({ status })).toEqual([]);
    expect(visitActions({ status: "Not Done" })).toEqual(["reschedule"]);
    expect(visitActions({ status: "Scheduled" })[0]).toBe("start");
    expect(
      visitActions({ status: "In Progress", arrivedAt: "2027-01-04" })
    ).not.toContain("arrive");
  });
});

describe("the agenda's reads", () => {
  const visit = (kind: string, status: string) => ({ status, type: { kind } });

  it("waits for installation until one is booked and nothing is measured", () => {
    expect(waitsForInstallation({ visits: [] })).toBe(true);
    expect(
      waitsForInstallation({ visits: [visit("Measurement", "Scheduled")] })
    ).toBe(false);
    expect(
      waitsForInstallation({ visits: [visit("Measurement", "Completed")] })
    ).toBe(true);
    expect(
      waitsForInstallation({ visits: [visit("Installation", "Scheduled")] })
    ).toBe(false);
    expect(
      waitsForInstallation({ visits: [visit("Installation", "Not Done")] })
    ).toBe(true);
    expect(
      waitsForInstallation({ customFields: { tipo: "base" }, visits: [] })
    ).toBe(false);
  });

  it("counts the days an open visit is behind", () => {
    const at = { visitDate: "2027-01-04" };
    expect(daysBehind({ ...at, status: "Scheduled" }, "2027-01-06")).toBe(2);
    expect(daysBehind({ ...at, status: "Scheduled" }, "2027-01-04")).toBe(0);
    expect(daysBehind({ ...at, status: "Scheduled" }, "2027-01-01")).toBe(0);
    expect(daysBehind({ ...at, status: "Completed" }, "2027-01-06")).toBe(0);
  });

  it("offers the first working day", () => {
    expect(nextVisitDay("2027-01-08")).toBe("2027-01-08");
    expect(nextVisitDay("2027-01-09")).toBe("2027-01-11");
    expect(nextVisitDay("2027-01-10")).toBe("2027-01-11");
  });

  it("opens on the open visits when the queue is unknown", () => {
    expect(visitQueue("validate").statuses).toEqual(["To Validate"]);
    expect(visitQueue("nothing").key).toBe("open");
    expect(visitQueue(null).key).toBe("open");
  });

  it("names the order by its SAE folio when it has one", () => {
    expect(
      orderLabel({ salesOrderId: "SO1", customFields: { saeFolio: "P-9" } })
    ).toBe("P-9");
    expect(orderLabel({ salesOrderId: "SO1" })).toBe("SO1");
  });

  it("tells a known refusal from any other failure", () => {
    expect(
      visitFailure("VISIT_ORDER_REQUIRED: an installation needs an order")
    ).toMatchObject({
      ok: false,
      code: "VISIT_ORDER_REQUIRED"
    });
    expect(visitFailure("VISIT_OWN_CREW: no")).toMatchObject({
      ok: false,
      code: "VISIT_OWN_CREW"
    });
    expect(visitFailure("connection refused")).toMatchObject({
      ok: false,
      code: null
    });
  });
});
