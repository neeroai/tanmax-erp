// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { agendaPeriod, agendaSlot, isAgendaWorkingDay } from "./agenda-period";

describe("a filtered agenda slot", () => {
  const visits = [
    {
      id: "installation",
      crewId: "crew-1",
      visitDate: "2027-01-04",
      slot: "Day" as const,
      type: { kind: "Installation" as const }
    },
    {
      id: "measurement",
      crewId: "crew-2",
      visitDate: "2027-01-04",
      slot: "Morning" as const,
      type: { kind: "Measurement" as const }
    }
  ];

  it("does not offer a half day occupied by a hidden whole-day visit", () => {
    for (const half of ["Morning", "Afternoon"] as const) {
      expect(
        agendaSlot(visits, "crew-1", "2027-01-04", half, "Measurement")
      ).toEqual({ occupied: true, visible: [] });
    }
  });

  it("shows only the selected family and leaves a free half day free", () => {
    expect(
      agendaSlot(visits, "crew-2", "2027-01-04", "Morning", "Measurement")
    ).toEqual({ occupied: true, visible: [visits[1]] });
    expect(
      agendaSlot(visits, "crew-2", "2027-01-04", "Afternoon", "Measurement")
    ).toEqual({ occupied: false, visible: [] });
  });
});

describe("the visit agenda period", () => {
  it("shows exactly the selected day, moving one day in each direction", () => {
    expect(agendaPeriod("day", "2027-01-06")).toEqual({
      days: ["2027-01-06"],
      previous: "2027-01-05",
      next: "2027-01-07"
    });
  });

  it("keeps weekends in the day view without jumping dates", () => {
    expect(agendaPeriod("day", "2027-01-09")).toEqual({
      days: ["2027-01-09"],
      previous: "2027-01-08",
      next: "2027-01-10"
    });
  });

  it("offers visit scheduling only on weekdays", () => {
    expect(isAgendaWorkingDay("2027-01-08")).toBe(true);
    expect(isAgendaWorkingDay("2027-01-09")).toBe(false);
    expect(isAgendaWorkingDay("2027-01-10")).toBe(false);
    expect(isAgendaWorkingDay("2027-01-11")).toBe(true);
  });

  it("keeps the Monday-to-Friday week when changing from the day view", () => {
    expect(agendaPeriod("week", "2027-01-06")).toEqual({
      days: [
        "2027-01-04",
        "2027-01-05",
        "2027-01-06",
        "2027-01-07",
        "2027-01-08"
      ],
      previous: "2026-12-30",
      next: "2027-01-13"
    });
  });

  it("includes six full Monday-first weeks in the monthly calendar", () => {
    const period = agendaPeriod("month", "2027-02-15");
    expect(period.days[0]).toBe("2027-02-01");
    expect(period.days).toHaveLength(42);
    expect(period.days).toContain("2027-02-06");
    expect(period.days).toContain("2027-02-07");
    expect(period.days.at(-1)).toBe("2027-03-14");
    expect(period.previous).toBe("2027-01-15");
    expect(period.next).toBe("2027-03-15");
  });

  it("keeps the preceding and following month days at year boundaries", () => {
    const period = agendaPeriod("month", "2027-01-31");
    expect(period.days[0]).toBe("2026-12-28");
    expect(period.days.at(-1)).toBe("2027-02-07");
    expect(period.days).toHaveLength(42);
    expect(period.previous).toBe("2026-12-31");
    expect(period.next).toBe("2027-02-28");
  });
});
