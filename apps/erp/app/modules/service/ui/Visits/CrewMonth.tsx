// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { cn } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { useCompanyToday, useDateFormatter } from "~/hooks";
import { path } from "~/utils/path";
import type { VisitKind } from "../../service.visits";
import type { Crew, ServiceVisit } from "../../types";
import type { CrewJob } from "./CrewAgenda";
import { useVisitSlotShort, useVisitTypeName } from "./VisitStatus";

/** Six calendar weeks with visits and service jobs, including weekends. */
export function CrewMonth({
  days,
  month,
  visits,
  jobs,
  crews,
  kind
}: {
  days: string[];
  /** yyyy-mm: the days of other months are dimmed. */
  month: string;
  visits: ServiceVisit[];
  jobs: CrewJob[];
  crews: Crew[];
  kind: VisitKind | null;
}) {
  const { t } = useLingui();
  const today = useCompanyToday();
  const { formatDate } = useDateFormatter();
  const slots = useVisitSlotShort();
  const typeName = useVisitTypeName();
  const shown = visits.filter(
    (visit) =>
      visit.status !== "Cancelled" &&
      visit.status !== "Not Done" &&
      (!kind || visit.type?.kind === kind)
  );
  const shownJobs = jobs.filter((job) => days.includes(job.date));

  return (
    <div className="min-h-0 flex-1 overflow-auto bg-card p-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]">
      <div className="grid grid-cols-1 gap-2 md:grid-cols-7">
        {days.map((day) => {
          const list = shown.filter((visit) => visit.visitDate === day);
          const dayJobs = shownJobs.filter((job) => job.date === day);
          const otherMonth = !day.startsWith(month);
          return (
            <section
              key={day}
              className={cn(
                "flex min-w-0 flex-col gap-1 rounded-md border p-2 md:min-h-28",
                otherMonth && "opacity-50",
                list.length === 0 && dayJobs.length === 0 && "max-md:hidden"
              )}
            >
              <h3
                className={cn(
                  "text-xs text-muted-foreground",
                  day === today && "font-semibold text-primary"
                )}
              >
                {formatDate(day, {
                  weekday: "short",
                  day: "numeric",
                  month: "short"
                })}
              </h3>
              {list.map((visit) => (
                <Link
                  key={visit.id}
                  to={path.to.serviceVisit(visit.id)}
                  className="flex min-w-0 flex-col rounded-md px-2 py-1 text-xs ring-1 ring-inset ring-border hover:bg-muted/60"
                >
                  <span className="truncate font-medium">
                    {visit.customer?.name}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {`${typeName(visit.type)} · ${slots[visit.slot]} · ${
                      visit.crew?.name ??
                      t({ message: "Without crew", context: "visit" })
                    }`}
                  </span>
                </Link>
              ))}
              {dayJobs.map((job) => (
                <Link
                  key={job.id}
                  to={path.to.serviceJob(job.serviceJobId)}
                  className="flex min-w-0 flex-col rounded-md bg-muted/50 px-2 py-1 text-xs ring-1 ring-inset ring-border hover:bg-muted"
                >
                  <span className="truncate font-medium">
                    {`${t({ message: "Service job", context: "visit" })} ${job.jobReadableId}`}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {[
                      job.customerName,
                      crews.find((crew) => crew.id === job.crewId)?.name
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </Link>
              ))}
            </section>
          );
        })}
      </div>
      {shown.length === 0 && shownJobs.length === 0 ? (
        <p className="pt-2 text-sm text-muted-foreground md:hidden">
          {t({ message: "No visits this month", context: "visit" })}
        </p>
      ) : null}
    </div>
  );
}
