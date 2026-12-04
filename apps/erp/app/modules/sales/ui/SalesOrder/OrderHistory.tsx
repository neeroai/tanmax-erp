// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Card, CardContent, CardHeader, CardTitle } from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatDate,
  formatDateTime,
  formatMoney
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useMemo } from "react";
import { orderStatusLabel } from "../../orders.tanmax";
import {
  type Change,
  describeChange,
  mergeTimeline,
  type TimelineEntry
} from "../../orders.tanmax.historial";
import { useOrderRecord, usePersonName } from "./useOrderRecord";

/** «Edit history»: each version, newest first, with what changed from and to. */
export function OrderEditHistory() {
  const { t, i18n } = useLingui();
  const { versions } = useOrderRecord();
  const personName = usePersonName();

  const kindLabel = (change: Change) => {
    const subject = change.subject ?? "";
    switch (change.kind) {
      case "quantity":
        return t({ message: `Quantity of ${subject}`, context: "order" });
      case "discount":
        return t({ message: `Discount of ${subject}`, context: "order" });
      case "item":
        return t({ message: "Product changed", context: "order" });
      case "add":
        return t({ message: "Products added", context: "order" });
      case "remove":
        return t({ message: "Product removed", context: "order" });
      case "deliveryDate":
        return t({ message: "Delivery date", context: "order" });
      default:
        return t({ message: "Order edited", context: "order" });
    }
  };

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>
          {t({ message: "Edit history", context: "order" })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {versions.length === 0 ? (
          <p className="pt-4 text-sm text-muted-foreground">
            {t({ message: "No edits yet", context: "order" })}
          </p>
        ) : (
          <ul className="flex flex-col divide-y">
            {versions.map((version) => {
              const change = describeChange(version);
              const shown = (value: string | null) =>
                change.kind === "deliveryDate" &&
                value &&
                /^\d{4}-\d{2}-\d{2}$/.test(value)
                  ? formatDate(value, undefined, i18n.locale)
                  : (value ?? "—");
              return (
                <li
                  key={version.id}
                  className="flex min-w-0 flex-col gap-1 py-3 text-sm"
                >
                  <div className="min-w-0 break-words font-medium">
                    {`v${version.version} · `}
                    {kindLabel(change)}
                  </div>
                  {change.from !== null || change.to !== null ? (
                    <div className="min-w-0 break-words">
                      {shown(change.from)}
                      {" → "}
                      {shown(change.to)}
                    </div>
                  ) : null}
                  <div className="min-w-0 break-words text-xs text-muted-foreground">
                    {personName(version.createdBy)}
                    {" · "}
                    {formatDateTime(version.createdAt, i18n.locale)}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** «Timeline»: transitions, down payments, authorizations and edits by time. */
export function OrderTimeline() {
  const { t, i18n } = useLingui();
  const { transitions, downPayments, approvals, versions } = useOrderRecord();
  const personName = usePersonName();
  const entries = useMemo(
    () => mergeTimeline({ transitions, downPayments, approvals, versions }),
    [transitions, downPayments, approvals, versions]
  );

  const stepName = (documentType: string) =>
    documentType === "salesOrderSupply"
      ? t({ message: "supply", context: "order" })
      : documentType === "salesOrderProduction"
        ? t({ message: "production", context: "order" })
        : documentType === "salesOrderDelivery"
          ? t({ message: "delivery", context: "order" })
          : t({ message: "cancellation", context: "order" });

  const words = (entry: TimelineEntry): string => {
    switch (entry.kind) {
      case "transition": {
        const label =
          orderStatusLabel[entry.subject as keyof typeof orderStatusLabel];
        const status = label ? t(label) : entry.subject;
        return t({ message: `Status changed to ${status}`, context: "order" });
      }
      case "downPayment": {
        const amount =
          entry.amount === null
            ? "—"
            : formatMoney(
                entry.amount,
                "en-US",
                "USD",
                DEFAULT_CURRENCY_DECIMALS
              );
        return t({
          message: `Down payment of ${amount} registered`,
          context: "order"
        });
      }
      case "approval-request": {
        const step = stepName(entry.subject);
        return t({ message: `Requested ${step}`, context: "order" });
      }
      case "approval-decision": {
        const step = stepName(entry.subject);
        return entry.state === "Approved"
          ? t({ message: `Approved ${step}`, context: "order" })
          : t({ message: `Rejected ${step}`, context: "order" });
      }
      default:
        return t({ message: "Order edited", context: "order" });
    }
  };

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>{t({ message: "Timeline", context: "order" })}</CardTitle>
      </CardHeader>
      <CardContent>
        {entries.length === 0 ? (
          <p className="pt-4 text-sm text-muted-foreground">
            {t({ message: "Nothing has happened yet", context: "order" })}
          </p>
        ) : (
          <ol className="flex flex-col divide-y">
            {entries.map((entry) => (
              <li
                key={`${entry.kind}-${entry.id}`}
                className="flex min-w-0 flex-col gap-0.5 py-3 text-sm"
              >
                <div className="min-w-0 break-words">{words(entry)}</div>
                {entry.notes ? (
                  <div className="min-w-0 break-words text-muted-foreground">
                    {entry.notes}
                  </div>
                ) : null}
                <div className="min-w-0 break-words text-xs text-muted-foreground">
                  {personName(entry.by)}
                  {" · "}
                  {formatDateTime(entry.at, i18n.locale)}
                </div>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
