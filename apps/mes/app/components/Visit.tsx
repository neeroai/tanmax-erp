// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { Status } from "@carbon/react";
import { useLingui } from "@lingui/react/macro";

type Enums = Database["public"]["Enums"];

const COLOR = {
  Pending: "yellow",
  Scheduled: "blue",
  "In Progress": "orange",
  "To Validate": "purple",
  Completed: "green",
  "Not Done": "red",
  Cancelled: "gray"
} as const satisfies Record<Enums["serviceVisitStatus"], string>;

/** A visit's state, in the ERP's colors (`service/ui/Visits/VisitStatus`). */
export function VisitStatus({
  status
}: {
  status: Enums["serviceVisitStatus"];
}) {
  const { t } = useLingui();
  const labels: Record<Enums["serviceVisitStatus"], string> = {
    Pending: t({ message: "To authorize", context: "visit" }),
    Scheduled: t({ message: "Scheduled", context: "visit" }),
    "In Progress": t({ message: "In progress", context: "visit" }),
    "To Validate": t({ message: "To validate", context: "visit" }),
    Completed: t({ message: "Done", context: "visit" }),
    "Not Done": t({ message: "Not done", context: "visit" }),
    Cancelled: t({ message: "Cancelled", context: "visit" })
  };
  return <Status color={COLOR[status]}>{labels[status]}</Status>;
}

export function useVisitSlots(): Record<Enums["serviceVisitSlot"], string> {
  const { t } = useLingui();
  return {
    Morning: t({ message: "Morning (9–14 h)", context: "visit" }),
    Afternoon: t({ message: "Afternoon (14–18 h)", context: "visit" }),
    Day: t({ message: "Whole day", context: "visit" })
  };
}

export function useVisitTypeName() {
  const { t } = useLingui();
  const kinds: Record<Enums["serviceVisitKind"], string> = {
    Measurement: t({ message: "Measurement", context: "visit" }),
    Installation: t({ message: "Installation", context: "visit" }),
    Service: t({ message: "Service call", context: "visit" }),
    Delivery: t({ message: "Delivery", context: "visit" }),
    Pickup: t({ message: "Pickup", context: "visit" })
  };
  return (
    type: { name: string; kind: Enums["serviceVisitKind"] } | null | undefined
  ) => (!type ? "—" : type.name === type.kind ? kinds[type.kind] : type.name);
}
