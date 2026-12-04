// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getDayOfWeek, parseDate, startOfWeek } from "@internationalized/date";
import type { VisitKind, VisitSlot } from "../../service.visits";

/** Keep occupancy independent of the selected family of visits. */
export function agendaSlot<
  T extends {
    crewId: string | null;
    visitDate: string;
    slot: VisitSlot;
    type: { kind: VisitKind } | null;
  }
>(
  visits: T[],
  crewId: string,
  day: string,
  half: VisitSlot,
  kind: VisitKind | null
) {
  const occupied = visits.filter(
    (visit) =>
      (visit.crewId ?? "") === crewId &&
      visit.visitDate === day &&
      (visit.slot === half || visit.slot === "Day")
  );
  return {
    occupied: occupied.length > 0,
    visible: kind
      ? occupied.filter((visit) => visit.type?.kind === kind)
      : occupied
  };
}

/** Ignore malformed date parameters and use the company's current day. */
export function visitAgendaDate(value: string | null, companyToday: string) {
  if (!value) return companyToday;
  try {
    return parseDate(value).toString();
  } catch {
    return companyToday;
  }
}

/** Visits take working days, even when the daily view shows a weekend. */
export function isAgendaWorkingDay(date: string) {
  return getDayOfWeek(parseDate(date), "en-GB") < 5;
}

/** Unassigned visits do not reserve a crew's half day. */
export function canScheduleAgendaSlot(
  crewId: string | null,
  occupied: boolean,
  canCreate: boolean,
  day: string,
  today: string
) {
  return (
    canCreate &&
    day >= today &&
    isAgendaWorkingDay(day) &&
    (crewId === null || !occupied)
  );
}

/** Dates and navigation for the crew agenda; all values are calendar dates. */
export function agendaPeriod(view: "day" | "week" | "month", date: string) {
  const day = parseDate(date);
  if (view === "day") {
    return {
      days: [date],
      previous: day.subtract({ days: 1 }).toString(),
      next: day.add({ days: 1 }).toString()
    };
  }
  const first = startOfWeek(
    view === "month" ? day.set({ day: 1 }) : day,
    "en-GB"
  );
  // The month is the legacy Monday-first six-week calendar. Week view keeps
  // Carbon's weekday crew grid, but monthly jobs can also fall on weekends.
  const length = view === "month" ? 42 : 5;
  const days = Array.from({ length }, (_, i) => first.add({ days: i }).toString());
  const step = view === "week" ? { days: 7 } : { months: 1 };
  return {
    days,
    previous: day.subtract(step).toString(),
    next: day.add(step).toString()
  };
}
