// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button, MenuIcon, MenuItem, useViewport } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useMemo } from "react";
import {
  LuCalendar,
  LuClipboardList,
  LuClock,
  LuFolder,
  LuSquareUser,
  LuStar,
  LuTriangleAlert,
  LuUsers
} from "react-icons/lu";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Hyperlink, New, Table } from "~/components";
import type { InfiniteOptions } from "~/components/Table/types";
import { useDateFormatter, usePermissions } from "~/hooks";
import { useCustomers } from "~/stores";
import { path } from "~/utils/path";
import {
  orderLabel,
  type VisitQueueKey,
  type VisitStatus as VisitStatusType,
  visitCustomerSite,
  visitQueues,
  visitSlots
} from "../../service.visits";
import type { Crew, ServiceVisit, ServiceVisitType } from "../../types";
import {
  useVisitSlotShort,
  useVisitTypeName,
  VisitSignals,
  VisitStatus
} from "./VisitStatus";

type VisitsTableProps = {
  data: ServiceVisit[];
  count: number;
  types: ServiceVisitType[];
  crews: Crew[];
  queue: VisitQueueKey;
  counts: Partial<Record<VisitStatusType, number>>;
  infinite: InfiniteOptions;
};

/** Every visit, by state, newest day last. */
const VisitsTable = memo(
  ({
    data,
    count,
    types,
    crews,
    queue,
    counts,
    infinite
  }: VisitsTableProps) => {
    const { t } = useLingui();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const permissions = usePermissions();
    const { isPhone } = useViewport();
    const { formatDate } = useDateFormatter();
    const [customers] = useCustomers();
    const slots = useVisitSlotShort();
    const typeName = useVisitTypeName();

    const queueLabels: Record<VisitQueueKey, string> = {
      open: t({ message: "Open", context: "visit" }),
      pending: t({ message: "To authorize", context: "visit" }),
      scheduled: t({ message: "Scheduled", context: "visit" }),
      progress: t({ message: "In progress", context: "visit" }),
      validate: t({ message: "To validate", context: "visit" }),
      done: t({ message: "Done", context: "visit" }),
      gone: t({ message: "Not done or cancelled", context: "visit" }),
      all: t({ message: "All", context: "visit" })
    };

    const columns = useMemo<ColumnDef<ServiceVisit>[]>(
      () => [
        {
          accessorKey: "visitDate",
          header: t({ message: "Day", context: "visit" }),
          cell: ({ row }) => (
            <Hyperlink to={path.to.serviceVisit(row.original.id)}>
              <span className="whitespace-nowrap">
                {formatDate(row.original.visitDate, {
                  weekday: "short",
                  day: "numeric",
                  month: "short"
                })}
              </span>
            </Hyperlink>
          ),
          meta: {
            icon: <LuCalendar />,
            mobile: "P1",
            filter: { type: "dateRange" }
          }
        },
        {
          accessorKey: "slot",
          header: t({ message: "Half day", context: "visit" }),
          cell: ({ row }) => slots[row.original.slot],
          meta: {
            icon: <LuClock />,
            mobile: "P3",
            filter: {
              type: "static",
              options: visitSlots.map((slot) => ({
                value: slot,
                label: slots[slot]
              }))
            }
          }
        },
        {
          accessorKey: "visitTypeId",
          header: t({ message: "Type", context: "visit" }),
          cell: ({ row }) => typeName(row.original.type),
          meta: {
            icon: <LuClipboardList />,
            mobile: "P3",
            filter: {
              type: "static",
              options: types.map((type) => ({
                value: type.id,
                label: typeName(type)
              }))
            },
            exportValue: (row: ServiceVisit) => typeName(row.type)
          }
        },
        {
          accessorKey: "customerId",
          header: t({ message: "Customer · Site", context: "visit" }),
          cell: ({ row }) => (
            <div className="flex min-w-0 max-w-[260px] flex-col">
              <span className="truncate font-medium">
                {row.original.customer?.name}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {row.original.location?.name ?? "—"}
              </span>
            </div>
          ),
          meta: {
            icon: <LuSquareUser />,
            mobile: "P2",
            filter: {
              type: "static",
              options: customers?.map((customer) => ({
                value: customer.id,
                label: customer.name
              }))
            },
            exportValue: visitCustomerSite
          }
        },
        {
          id: "order",
          header: t({ message: "Order", context: "visit" }),
          enableSorting: false,
          accessorFn: (row) =>
            row.salesOrder ? orderLabel(row.salesOrder) : "",
          cell: ({ row }) =>
            row.original.salesOrder ? (
              <Hyperlink
                to={path.to.salesOrderDetails(row.original.salesOrder.id)}
              >
                {orderLabel(row.original.salesOrder)}
              </Hyperlink>
            ) : (
              "—"
            ),
          meta: { icon: <LuFolder /> }
        },
        {
          accessorKey: "crewId",
          header: t({ message: "Crew", context: "visit" }),
          cell: ({ row }) => row.original.crew?.name ?? "—",
          meta: {
            icon: <LuUsers />,
            filter: {
              type: "static",
              options: crews.map((crew) => ({
                value: crew.id,
                label: crew.name
              }))
            },
            exportValue: (row: ServiceVisit) => row.crew?.name ?? ""
          }
        },
        {
          accessorKey: "status",
          header: t({ message: "Status", context: "visit" }),
          cell: ({ row }) => <VisitStatus status={row.original.status} />,
          meta: { icon: <LuStar />, mobile: "P2", mobilePill: true }
        },
        {
          id: "signals",
          header: t({ message: "To look at", context: "visit" }),
          enableSorting: false,
          cell: ({ row }) => <VisitSignals visit={row.original} />,
          meta: { icon: <LuTriangleAlert />, mobile: "P3" }
        }
      ],
      [crews, customers, formatDate, slots, t, typeName, types]
    );

    const queueUrl = (key: VisitQueueKey) => {
      const params = new URLSearchParams(searchParams);
      if (key === "open") params.delete("queue");
      else params.set("queue", key);
      params.delete("after");
      params.delete("count");
      return `?${params}`;
    };

    const rescheduleFilter = searchParams
      .getAll("filter")
      .some((filter) => filter.split(":")[0] === "rescheduledFromId");
    const clearRescheduleUrl = () => {
      const params = new URLSearchParams(searchParams);
      const filters = params
        .getAll("filter")
        .filter((filter) => filter.split(":")[0] !== "rescheduledFromId");
      params.delete("filter");
      for (const filter of filters) params.append("filter", filter);
      params.delete("after");
      params.delete("count");
      return `?${params}`;
    };

    const tabs = (
      <>
        <div className="flex flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-border bg-card pb-2 md:flex-wrap">
          {visitQueues.map((entry) => {
            const active = entry.key === queue;
            const total = entry.statuses.reduce(
              (sum: number, status) => sum + (counts[status] ?? 0),
              0
            );
            return (
              <Link
                key={entry.key}
                to={queueUrl(entry.key)}
                aria-current={active ? "page" : undefined}
                className={`flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm max-md:min-h-11 ${
                  active
                    ? "bg-accent font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-accent/50"
                }`}
              >
                {queueLabels[entry.key]}
                <span className="rounded-full bg-muted px-2 text-xs">
                  {total}
                </span>
              </Link>
            );
          })}
        </div>
        {rescheduleFilter ? (
          <div className="flex items-center gap-2 py-2 text-sm">
            <span>{t({ message: "Rescheduled", context: "visit" })}</span>
            <Button asChild variant="link" size="sm">
              <Link to={clearRescheduleUrl()}>{t`View all`}</Link>
            </Button>
          </div>
        ) : null}
      </>
    );

    return (
      <div className="flex h-full w-full flex-col max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]">
        {isPhone ? <div className="px-4">{tabs}</div> : null}
        <div className="min-h-0 flex-1">
          <Table<ServiceVisit>
            belowTitle={isPhone ? undefined : tabs}
            count={count}
            columns={columns}
            data={data}
            infinite={infinite}
            defaultColumnPinning={{ left: ["visitDate"] }}
            primaryAction={
              permissions.has({ "service.visits": "Create" }) && (
                <New
                  label={t({ message: "Visit", context: "visit" })}
                  to={path.to.serviceVisitNew}
                />
              )
            }
            renderContextMenu={(row) => (
              <MenuItem onClick={() => navigate(path.to.serviceVisit(row.id))}>
                <MenuIcon icon={<LuCalendar />} />
                {t({ message: "View visit", context: "visit" })}
              </MenuItem>
            )}
            title={t({ message: "Visits", context: "visit" })}
            table="serviceVisit"
            withSearch={false}
          />
        </div>
      </div>
    );
  }
);
VisitsTable.displayName = "VisitsTable";

export default VisitsTable;
