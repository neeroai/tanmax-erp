// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Button } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { useDateFormatter, usePermissions } from "~/hooks";
import {
  useVisitSlotShort,
  useVisitTypeName,
  VisitSignals,
  VisitStatus
} from "~/modules/service/ui/Visits/VisitStatus";
import { path } from "~/utils/path";
import type { ConversationData } from "./types";

/** The open visits of the linked customer, and the way to schedule one. */
export default function CustomerVisits({
  data,
  salesOrderId
}: {
  data: ConversationData;
  salesOrderId: string | null;
}) {
  const { t } = useLingui();
  const { formatDate } = useDateFormatter();
  const slots = useVisitSlotShort();
  const typeName = useVisitTypeName();
  const canSchedule = usePermissions().has({ "service.visits": "Create" });
  const { customerId } = data.conversation;
  if (!customerId) return null;
  const params = new URLSearchParams({
    customerId,
    ...(salesOrderId ? { salesOrderId } : {})
  });

  return (
    <div className="space-y-2">
      {data.visitsFailed && (
        <p role="alert" className="text-xs text-destructive">
          <Trans>The visits could not be loaded.</Trans>
        </p>
      )}
      {data.visits?.map((visit) => (
        <Link
          key={visit.id}
          to={path.to.serviceVisit(visit.id)}
          className="block space-y-1 rounded-lg border p-2 hover:bg-accent/40"
        >
          <span className="block">
            {`${typeName(visit.type)} · ${formatDate(visit.visitDate)} · ${slots[visit.slot]}`}
          </span>
          <span className="flex flex-wrap items-center gap-1">
            <VisitStatus status={visit.status} />
            <VisitSignals visit={visit} />
          </span>
        </Link>
      ))}
      {data.visits?.length === 0 && (
        <p className="pt-1 text-muted-foreground">
          {t({ message: "No open visits", context: "visit" })}
        </p>
      )}
      {canSchedule && (
        <Button asChild size="sm" variant="secondary">
          <Link to={`${path.to.serviceVisitNew}?${params}`}>
            {t({ message: "Schedule visit", context: "visit" })}
          </Link>
        </Button>
      )}
    </div>
  );
}
