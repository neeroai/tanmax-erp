// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { groupTeamRoutes } from "./team-routes";

it("groups today's and tomorrow's active bookings by crew and includes unassigned visits", () => {
  const visit = (
    id: string,
    visitDate: string,
    crewId: string | null,
    status = "Scheduled"
  ) => ({
    id,
    visitDate,
    crewId,
    status,
    slot: "Morning" as const
  });
  const rows = groupTeamRoutes(
    [
      visit("tomorrow", "2027-01-05", "c1"),
      visit("today", "2027-01-04", "c1"),
      visit("unassigned", "2027-01-05", null),
      visit("cancelled", "2027-01-04", "c2", "Cancelled"),
      visit("not-done", "2027-01-04", "c2", "Not Done"),
      visit("day-after", "2027-01-06", "c2")
    ],
    ["2027-01-04", "2027-01-05"]
  );
  expect(
    rows.map((row) => ({
      crewId: row.crewId,
      days: row.days.map((day) => day.visits.map((entry) => entry.id))
    }))
  ).toEqual([
    { crewId: "c1", days: [["today"], ["tomorrow"]] },
    { crewId: null, days: [[], ["unassigned"]] }
  ]);
});
