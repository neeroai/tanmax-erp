// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { Card, CardContent, CardHeader, CardTitle } from "@carbon/react";
import { formatDateTime } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { StepBlock } from "../../orders.tanmax.historial";
import type { OrderApprovalStep, StepState } from "../../orders.tanmax.reglas";
import { useOrderRecord, usePersonName } from "./useOrderRecord";

/** The three authorizations in order, with their state, who gave them and why one waits. */
export function OrderAuthorizations() {
  const { t, i18n } = useLingui();
  const { steps, cancellation, taxesDownPayment } = useOrderRecord();
  const personName = usePersonName();
  if (!taxesDownPayment) return null;

  const stepLabel = (step: OrderApprovalStep) =>
    step === "Supply"
      ? t({ message: "Supply", context: "order" })
      : step === "Production"
        ? t({ message: "Production", context: "order" })
        : t({ message: "Delivery", context: "order" });
  const stateLabel = (state: StepState) =>
    state === "approved"
      ? t({ message: "Authorized", context: "order" })
      : state === "pending"
        ? t({ message: "Requested", context: "order" })
        : state === "ready"
          ? t({ message: "Ready to authorize", context: "order" })
          : t({ message: "Waiting", context: "order" });
  const stateClass = (state: StepState) =>
    state === "approved"
      ? "bg-emerald-100 text-emerald-800"
      : state === "waiting"
        ? "bg-muted text-muted-foreground"
        : "bg-amber-100 text-amber-800";
  const blockLabel = (block: StepBlock) =>
    block === "downPayment"
      ? t({
          message: "Needs a validated down payment",
          context: "order"
        })
      : block === "measure"
        ? t({
            message: "The order must be measured first",
            context: "order"
          })
        : t({
            message: "The previous authorization is missing",
            context: "order"
          });

  return (
    <Card>
      <CardHeader className="border-b bg-transparent">
        <CardTitle>
          {t({ message: "Authorizations", context: "order" })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col divide-y">
          {steps.map((step, index) => {
            const given = step.state === "approved" ? step.request : null;
            return (
              <li
                key={step.step}
                className="flex min-w-0 flex-col gap-1 py-3 text-sm"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    {index + 1}. {stepLabel(step.step)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${stateClass(step.state)}`}
                  >
                    {stateLabel(step.state)}
                  </span>
                </div>
                {given ? (
                  <div className="min-w-0 break-words text-muted-foreground">
                    {personName(given.decisionBy)}
                    {given.decisionAt
                      ? ` · ${formatDateTime(given.decisionAt, i18n.locale)}`
                      : ""}
                    {given.decisionNotes ? ` · ${given.decisionNotes}` : ""}
                  </div>
                ) : null}
                {step.state === "pending" && step.request ? (
                  <div className="min-w-0 break-words text-muted-foreground">
                    {t({ message: "Requested by", context: "order" })}{" "}
                    {personName(step.request.requestedBy)}
                    {" · "}
                    {formatDateTime(step.request.requestedAt, i18n.locale)}
                  </div>
                ) : null}
                {step.block ? (
                  <div className="min-w-0 break-words text-muted-foreground">
                    {blockLabel(step.block)}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        {cancellation ? (
          <div
            role="status"
            className="mt-3 flex min-w-0 flex-col gap-1 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-900"
          >
            <span className="font-medium">
              {t({ message: "Cancellation requested", context: "order" })}
            </span>
            <span className="min-w-0 break-words">
              {personName(cancellation.requestedBy)}
              {" · "}
              {formatDateTime(cancellation.requestedAt, i18n.locale)}
            </span>
            {cancellation.requestNotes ? (
              <span className="min-w-0 break-words">
                {cancellation.requestNotes}
              </span>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
