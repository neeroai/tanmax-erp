// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Card, CardContent, CardHeader, CardTitle } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { useDateFormatter } from "~/hooks";
import { path } from "~/utils/path";
import { orderLabel } from "../../service.visits";
import type { Crew, ServiceVisit } from "../../types";
import { groupTeamRoutes } from "./team-routes";
import {
  useVisitSlotShort,
  useVisitTypeName,
  VisitStatus
} from "./VisitStatus";

/** Today's and tomorrow's bookings, by the people who will visit. */
export function TeamRoutes({
  days,
  visits,
  crews
}: {
  days: string[];
  visits: ServiceVisit[];
  crews: Crew[];
}) {
  const { t } = useLingui();
  const { formatDate } = useDateFormatter();
  const slots = useVisitSlotShort();
  const typeName = useVisitTypeName();
  const names = new Map(crews.map((crew) => [crew.id, crew.name]));
  const groups = groupTeamRoutes(visits, days).sort((a, b) => {
    if (a.crewId === null) return 1;
    if (b.crewId === null) return -1;
    return (names.get(a.crewId) ?? a.crewId).localeCompare(
      names.get(b.crewId) ?? b.crewId
    );
  });
  if (groups.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        {t({ message: "No visits today or tomorrow", context: "visit" })}
      </p>
    );
  }
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-auto p-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]">
      {groups.map((group) => (
        <Card
          key={group.crewId === null ? "unassigned" : `crew:${group.crewId}`}
        >
          <CardHeader>
            <CardTitle>
              {group.crewId === null
                ? t({ message: "Without crew", context: "visit" })
                : (names.get(group.crewId) ?? group.crewId)}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-2">
            {group.days.map((day, index) => (
              <section key={day.date} className="min-w-0">
                <h3 className="mb-2 text-sm font-medium">
                  {`${index === 0 ? t({ message: "Today", context: "visit" }) : t`Tomorrow`} · ${formatDate(day.date, { weekday: "long", day: "numeric", month: "long" })}`}
                </h3>
                <ul className="divide-y">
                  {day.visits.map((visit) => (
                    <li key={visit.id}>
                      <Link
                        to={path.to.serviceVisit(visit.id)}
                        className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm hover:underline"
                      >
                        <span className="font-medium">
                          {visit.customer?.name ?? "—"}
                        </span>
                        {visit.location?.name ? (
                          <span>{visit.location.name}</span>
                        ) : null}
                        <span>{`${typeName(visit.type)} · ${slots[visit.slot]}`}</span>
                        {visit.salesOrder ? (
                          <span>{orderLabel(visit.salesOrder)}</span>
                        ) : null}
                        <VisitStatus status={visit.status} />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
