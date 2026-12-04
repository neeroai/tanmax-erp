// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Link } from "react-router";
import { useDateFormatter, usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import type { ServiceVisit } from "../../types";
import {
  useVisitSlotShort,
  useVisitTypeName,
  VisitSignals,
  VisitStatus
} from "./VisitStatus";

/** The visits of an order, by day, and the way to schedule another one. */
export function OrderVisits({
  visits,
  order
}: {
  visits: ServiceVisit[];
  order: {
    id: string;
    customerId: string | null;
    customerContactId: string | null;
    status: string | null;
  };
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const { formatDate } = useDateFormatter();
  const slots = useVisitSlotShort();
  const typeName = useVisitTypeName();
  const canSchedule =
    permissions.has({ "service.visits": "Create" }) &&
    order.status !== "Cancelled" &&
    order.customerId !== null;
  const params = new URLSearchParams({
    salesOrderId: order.id,
    customerId: order.customerId ?? "",
    ...(order.customerContactId
      ? { customerContactId: order.customerContactId }
      : {}),
    kind: order.status === "Ready" ? "Installation" : "Measurement"
  });

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>{t({ message: "Visits", context: "visit" })}</CardTitle>
        <CardDescription>
          {visits.length === 0
            ? t({ message: "No visits yet", context: "visit" })
            : visits.length === 1
              ? t({ message: "1 visit", context: "visit" })
              : t({ message: `${visits.length} visits`, context: "visit" })}
        </CardDescription>
        {canSchedule ? (
          <CardAction>
            <Button asChild variant="secondary">
              <Link to={`${path.to.serviceVisitNew}?${params}`}>
                {t({ message: "Schedule visit", context: "visit" })}
              </Link>
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>
      {visits.length > 0 ? (
        <CardContent className="flex flex-col divide-y p-0">
          {visits.map((visit) => (
            <Link
              key={visit.id}
              to={path.to.serviceVisit(visit.id)}
              className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 px-6 py-3 text-sm hover:bg-muted/60"
            >
              <span className="min-w-28 font-medium">
                {typeName(visit.type)}
              </span>
              <span>{`${formatDate(visit.visitDate)} · ${slots[visit.slot]}`}</span>
              <span className="text-muted-foreground">
                {visit.crew?.name ??
                  t({ message: "Without crew", context: "visit" })}
              </span>
              <VisitStatus status={visit.status} />
              <VisitSignals visit={visit} />
            </Link>
          ))}
        </CardContent>
      ) : null}
    </Card>
  );
}
