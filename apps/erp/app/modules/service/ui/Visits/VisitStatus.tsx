// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Status } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useCompanyToday } from "~/hooks";
import {
  daysBehind,
  type VisitKind,
  type VisitSlot,
  type VisitStatus as VisitStatusType
} from "../../service.visits";

const STATUS_COLOR = {
  Pending: "yellow",
  Scheduled: "blue",
  "In Progress": "orange",
  "To Validate": "purple",
  Completed: "green",
  "Not Done": "red",
  Cancelled: "gray"
} as const satisfies Record<VisitStatusType, string>;

export function useVisitStatusLabels(): Record<VisitStatusType, string> {
  const { t } = useLingui();
  return {
    Pending: t({ message: "To authorize", context: "visit" }),
    Scheduled: t({ message: "Scheduled", context: "visit" }),
    "In Progress": t({ message: "In progress", context: "visit" }),
    "To Validate": t({ message: "To validate", context: "visit" }),
    Completed: t({ message: "Done", context: "visit" }),
    "Not Done": t({ message: "Not done", context: "visit" }),
    Cancelled: t({ message: "Cancelled", context: "visit" })
  };
}

export function VisitStatus({ status }: { status: VisitStatusType }) {
  const labels = useVisitStatusLabels();
  return <Status color={STATUS_COLOR[status]}>{labels[status]}</Status>;
}

export function useVisitSlotLabels(): Record<VisitSlot, string> {
  const { t } = useLingui();
  return {
    Morning: t({ message: "Morning (9–14 h)", context: "visit" }),
    Afternoon: t({ message: "Afternoon (14–18 h)", context: "visit" }),
    Day: t({ message: "Whole day", context: "visit" })
  };
}

/** The half day without its hours, for tight places. */
export function useVisitSlotShort(): Record<VisitSlot, string> {
  const { t } = useLingui();
  return {
    Morning: t({ message: "Morning", context: "visit" }),
    Afternoon: t({ message: "Afternoon", context: "visit" }),
    Day: t({ message: "Whole day", context: "visit" })
  };
}

export function useVisitKindLabels(): Record<VisitKind, string> {
  const { t } = useLingui();
  return {
    Measurement: t({ message: "Measurement", context: "visit" }),
    Installation: t({ message: "Installation", context: "visit" }),
    Service: t({ message: "Service call", context: "visit" }),
    Delivery: t({ message: "Delivery", context: "visit" }),
    Pickup: t({ message: "Pickup", context: "visit" })
  };
}

/** A type named after its kind reads in the person's language. */
export function useVisitTypeName() {
  const kinds = useVisitKindLabels();
  return (type: { name: string; kind: VisitKind } | null | undefined) =>
    !type ? "—" : type.name === type.kind ? kinds[type.kind] : type.name;
}

const Chip = ({ children }: { children: ReactNode }) => (
  <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
    {children}
  </span>
);

/** What an open visit still needs: its crew, the customer's word, its day. */
export function VisitSignals({
  visit
}: {
  visit: {
    status: VisitStatusType;
    visitDate: string;
    crewId: string | null;
    customerConfirmedAt: string | null;
  };
}) {
  const { t } = useLingui();
  const today = useCompanyToday();
  const days = daysBehind(visit, today);
  const open = visit.status === "Pending" || visit.status === "Scheduled";
  const chips = [
    days === 1
      ? t({ message: "1 day behind", context: "visit" })
      : days > 1
        ? t({ message: `${days} days behind`, context: "visit" })
        : null,
    open && !visit.crewId
      ? t({ message: "Without crew", context: "visit" })
      : null,
    open && !visit.customerConfirmedAt
      ? t({ message: "Customer not confirmed", context: "visit" })
      : null
  ].filter((chip): chip is string => chip !== null);
  if (chips.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1">
      {chips.map((chip) => (
        <Chip key={chip}>{chip}</Chip>
      ))}
    </span>
  );
}
