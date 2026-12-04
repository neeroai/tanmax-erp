// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, cn, Table, Tbody, Td, Th, Thead, Tr } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { LuPlus } from "react-icons/lu";
import { Link } from "react-router";
import { DateTime } from "~/components";
import { useCompanyToday, useDateFormatter, usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import {
  orderLabel,
  type VisitKind,
  type VisitSlot
} from "../../service.visits";
import type { Crew, ServiceVisit } from "../../types";
import { agendaSlot, canScheduleAgendaSlot } from "./agenda-period";
import {
  useVisitSlotShort,
  useVisitTypeName,
  VisitSignals,
  VisitStatus
} from "./VisitStatus";

/** A service job of the crew's people on one day. */
export type CrewJob = {
  id: string;
  serviceJobId: string;
  jobReadableId: string;
  customerName: string | null;
  crewId: string;
  date: string;
};

export type OrderToInstall = {
  id: string;
  salesOrderId: string | null;
  customFields: unknown;
  customerId: string | null;
  customer: { name: string | null } | null;
};

type CrewAgendaProps = {
  days: string[];
  crews: Crew[];
  visits: ServiceVisit[];
  jobs: CrewJob[];
  toInstall: OrderToInstall[];
  saeUnavailable: boolean;
  kind: VisitKind | null;
};

const HALVES = ["Morning", "Afternoon"] as const satisfies readonly VisitSlot[];
const NO_CREW = "";

/**
 * The week of the crews: one row per crew, a morning and an afternoon per day,
 * with its visits and the service jobs of its people. «Without crew» is last.
 */
export function CrewAgenda({
  days,
  crews,
  visits,
  jobs,
  toInstall,
  saeUnavailable,
  kind
}: CrewAgendaProps) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const today = useCompanyToday();
  const slots = useVisitSlotShort();
  const { formatDate } = useDateFormatter();
  const canCreate = permissions.has({ "service.visits": "Create" });

  const shown = visits.filter(
    (visit) => visit.status !== "Cancelled" && visit.status !== "Not Done"
  );
  const rows = [
    ...crews
      .filter(
        (crew) => crew.active || shown.some((visit) => visit.crewId === crew.id)
      )
      .map((crew) => ({ id: crew.id, name: crew.name })),
    {
      id: NO_CREW,
      name: t({ message: "Without crew", context: "visit" })
    }
  ];
  const visible = kind
    ? shown.filter((visit) => visit.type?.kind === kind)
    : shown;
  const visitsOf = (crewId: string, day: string) =>
    visible.filter(
      (visit) => (visit.crewId ?? NO_CREW) === crewId && visit.visitDate === day
    );
  const jobsOf = (crewId: string, day: string) =>
    jobs.filter((job) => job.crewId === crewId && job.date === day);

  const newVisit = (crewId: string, day: string, half: VisitSlot) => {
    const params = new URLSearchParams({ date: day, slot: half });
    if (crewId) params.set("crewId", crewId);
    if (kind) params.set("kind", kind);
    return `${path.to.serviceVisitNew}?${params}`;
  };

  const half = (crewId: string, day: string, slot: VisitSlot) => {
    const { occupied, visible: list } = agendaSlot(
      shown,
      crewId,
      day,
      slot,
      kind
    );
    const maySchedule = canScheduleAgendaSlot(
      crewId || null,
      occupied,
      canCreate,
      day,
      today
    );
    return (
      <div key={slot} className="flex min-w-0 flex-col gap-1">
        <span className="text-[11px] text-muted-foreground">{slots[slot]}</span>
        {list.map((visit) => (
          <VisitBlock key={visit.id} visit={visit} />
        ))}
        {maySchedule ? (
          <Link
            to={newVisit(crewId, day, slot)}
            className="flex min-h-9 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground hover:bg-muted/60 max-md:min-h-11"
            aria-label={`${t({ message: "Schedule visit", context: "visit" })}: ${formatDate(day)}, ${slots[slot]}`}
          >
            <LuPlus className="size-3.5" />
          </Link>
        ) : null}
        {list.length === 0 && !maySchedule ? (
          <span className="text-xs text-muted-foreground/60">—</span>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col lg:flex-row">
      <div className="min-h-0 min-w-0 flex-1 overflow-auto bg-card max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]">
        {/* Phones: one day after another, as the crew reads it. */}
        <div className="flex flex-col gap-5 p-4 md:hidden">
          {days.map((day) => (
            <section key={day} className="flex flex-col gap-3">
              <h2
                className={cn(
                  "text-sm font-semibold capitalize",
                  day === today && "text-primary"
                )}
              >
                {formatDate(day, {
                  weekday: "long",
                  day: "numeric",
                  month: "long"
                })}
              </h2>
              {rows.map((row) => {
                const list = visitsOf(row.id, day);
                const work = jobsOf(row.id, day);
                if (
                  row.id === NO_CREW &&
                  list.length === 0 &&
                  !canScheduleAgendaSlot(null, false, canCreate, day, today)
                )
                  return null;
                return (
                  <div
                    key={row.id}
                    className="flex min-w-0 flex-col gap-2 rounded-md border p-3"
                  >
                    <span className="text-sm font-medium">{row.name}</span>
                    {HALVES.map((slot) => half(row.id, day, slot))}
                    {work.map((job) => (
                      <JobBlock key={job.id} job={job} />
                    ))}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
        <div className="max-md:hidden">
          <Table full>
            <Thead>
              <Tr>
                <Th className="sticky left-0 top-0 z-20 min-w-[130px] bg-card">
                  {t({ message: "Crew", context: "visit" })}
                </Th>
                {days.map((day) => (
                  <Th
                    key={day}
                    className={cn(
                      "sticky top-0 z-10 min-w-[170px] bg-card text-center",
                      day === today && "text-primary"
                    )}
                  >
                    <DateTime
                      value={day}
                      variant="date"
                      dateOptions={{
                        weekday: "short",
                        month: "short",
                        day: "numeric"
                      }}
                    />
                  </Th>
                ))}
              </Tr>
            </Thead>
            <Tbody>
              {rows.map((row) => (
                <Tr
                  key={row.id}
                  className="border-b border-border/50 last:border-0"
                >
                  <Td className="sticky left-0 z-10 bg-card py-2 align-top font-medium">
                    {row.name}
                  </Td>
                  {days.map((day) => (
                    <Td
                      key={day}
                      className={cn(
                        "max-w-[220px] py-2 align-top",
                        day === today && "bg-muted/30"
                      )}
                    >
                      <div className="flex min-w-0 flex-col gap-2">
                        {HALVES.map((slot) => half(row.id, day, slot))}
                        {jobsOf(row.id, day).map((job) => (
                          <JobBlock key={job.id} job={job} />
                        ))}
                      </div>
                    </Td>
                  ))}
                </Tr>
              ))}
            </Tbody>
          </Table>
        </div>
      </div>
      <aside className="w-full shrink-0 overflow-auto border-t bg-card p-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)] lg:w-72 lg:border-l lg:border-t-0">
        <h2 className="pb-3 text-sm font-semibold">
          {t({ message: "To install", context: "visit" })}
          {!saeUnavailable && (
            <span className="ml-2 rounded-full bg-muted px-2 text-xs font-normal">
              {toInstall.length}
            </span>
          )}
        </h2>
        {saeUnavailable ? (
          <p className="text-sm text-muted-foreground" role="alert">
            {t({
              message:
                "SAE information is incomplete or expired. Refresh the integration",
              context: "visit"
            })}
          </p>
        ) : toInstall.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t({
              message: "No finished order waits for its installation.",
              context: "visit"
            })}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {toInstall.map((order) => (
              <li
                key={order.id}
                className="flex min-w-0 flex-col gap-2 rounded-md border p-3 text-sm"
              >
                <Link
                  to={path.to.salesOrderDetails(order.id)}
                  className="truncate font-medium hover:underline"
                >
                  {orderLabel(order)}
                </Link>
                <span className="break-words text-muted-foreground">
                  {order.customer?.name ?? "—"}
                </span>
                {canCreate ? (
                  <Button asChild variant="secondary" className="self-start">
                    <Link
                      to={`${path.to.serviceVisitNew}?${new URLSearchParams({
                        kind: "Installation",
                        salesOrderId: order.id,
                        ...(order.customerId
                          ? { customerId: order.customerId }
                          : {})
                      })}`}
                    >
                      {t({ message: "Schedule visit", context: "visit" })}
                    </Link>
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}

function VisitBlock({ visit }: { visit: ServiceVisit }) {
  const typeName = useVisitTypeName();
  return (
    <Link
      to={path.to.serviceVisit(visit.id)}
      className="flex min-w-0 flex-col gap-1 rounded-md bg-card px-2 py-1.5 text-left text-xs ring-1 ring-inset ring-border hover:bg-muted/60"
    >
      <span className="truncate font-medium">{typeName(visit.type)}</span>
      <span className="truncate">{visit.customer?.name}</span>
      {visit.salesOrder ? (
        <span className="truncate text-muted-foreground">
          {orderLabel(visit.salesOrder)}
        </span>
      ) : null}
      <span>
        <VisitStatus status={visit.status} />
      </span>
      <VisitSignals visit={visit} />
    </Link>
  );
}

function JobBlock({ job }: { job: CrewJob }) {
  const { t } = useLingui();
  return (
    <Link
      to={path.to.serviceJob(job.serviceJobId)}
      className="flex min-w-0 flex-col rounded-md bg-muted/50 px-2 py-1.5 text-xs ring-1 ring-inset ring-border hover:bg-muted"
    >
      <span className="truncate font-medium">
        {`${t({ message: "Service job", context: "visit" })} ${job.jobReadableId}`}
      </span>
      <span className="truncate text-muted-foreground">
        {job.customerName ?? "—"}
      </span>
    </Link>
  );
}
