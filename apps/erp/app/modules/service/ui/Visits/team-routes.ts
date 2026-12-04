// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

type RouteVisit = {
  id: string;
  visitDate: string;
  crewId: string | null;
  status: string;
  slot: "Morning" | "Afternoon" | "Day";
};

/** Current bookings by crew, including visits with no crew. */
export function groupTeamRoutes<T extends RouteVisit>(
  visits: T[],
  days: string[]
) {
  const grouped = new Map<string | null, T[]>();
  const included = new Set(days);
  for (const visit of visits) {
    if (
      !included.has(visit.visitDate) ||
      visit.status === "Cancelled" ||
      visit.status === "Not Done"
    )
      continue;
    const crew = grouped.get(visit.crewId) ?? [];
    crew.push(visit);
    grouped.set(visit.crewId, crew);
  }
  return [...grouped.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b)))
    .map(([crewId, visits]) => ({
      crewId,
      days: days.map((date) => ({
        date,
        visits: visits
          .filter((visit) => visit.visitDate === date)
          .sort((a, b) => {
            const slot = (value: RouteVisit["slot"]) =>
              value === "Afternoon" ? 1 : 0;
            return slot(a.slot) - slot(b.slot) || a.id.localeCompare(b.id);
          })
      }))
    }));
}
