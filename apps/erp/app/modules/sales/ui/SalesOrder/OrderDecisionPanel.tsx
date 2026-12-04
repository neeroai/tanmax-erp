// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Textarea
} from "@carbon/react";
import { DEFAULT_CURRENCY_DECIMALS, formatMoney } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { path } from "~/utils/path";
import {
  type OrderApproval,
  type OrderApprovalStep
} from "../../orders.tanmax.reglas";
import { OrderConfirm } from "./OrderConfirm";
import { useOrderAction } from "./useOrderAction";
import { useOrderRecord } from "./useOrderRecord";

type Pending =
  | { kind: "downPayment"; id: string }
  | { kind: "approval"; approval: OrderApproval };

/**
 * One decision: the note it needs, its buttons and the refusal it got. Rejecting
 * always needs a reason; so does authorizing delivery.
 */
function DecisionRow({
  title,
  detail,
  decision,
  canReject,
  notesRequiredToApprove,
  approveLabel,
  rejectLabel,
  confirmApprove
}: {
  title: string;
  detail?: string | null;
  decision: Pending;
  canReject: boolean;
  notesRequiredToApprove: boolean;
  approveLabel: string;
  rejectLabel: string;
  confirmApprove: string;
}) {
  const { t } = useLingui();
  const { orderId } = useOrderRecord();
  const { fetcher, busy, refusal } = useOrderAction();
  const [notes, setNotes] = useState("");
  const [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const send = (approve: boolean) => {
    const needsNotes = approve ? notesRequiredToApprove : true;
    if (needsNotes && !notes.trim()) {
      setMissing(true);
      return;
    }
    setMissing(false);
    const base: Record<string, string> =
      decision.kind === "downPayment"
        ? {
            intent: "downPayment",
            downPaymentId: decision.id,
            status: approve ? "Validated" : "Rejected"
          }
        : {
            intent: "approval",
            approval: decision.approval,
            decision: approve ? "Approved" : "Rejected"
          };
    fetcher.submit(
      { ...base, notes: notes.trim() },
      { method: "post", action: path.to.salesOrderDecision(orderId) }
    );
  };

  return (
    <li className="flex min-w-0 flex-col gap-2 py-3">
      <div className="min-w-0 break-words text-sm font-medium">{title}</div>
      {detail ? (
        <div className="min-w-0 break-words text-sm text-muted-foreground">
          {detail}
        </div>
      ) : null}
      <Textarea
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
        rows={2}
        maxLength={2000}
        aria-label={t({ message: "Note", context: "order" })}
        placeholder={
          notesRequiredToApprove
            ? t({ message: "Note (required)", context: "order" })
            : t({ message: "Note (required to reject)", context: "order" })
        }
      />
      {missing ? (
        <p role="alert" className="text-sm text-destructive">
          {t({ message: "A reason is required", context: "order" })}
        </p>
      ) : null}
      {refusal ? (
        <p role="alert" className="text-sm text-destructive">
          {refusal}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="lg"
          isDisabled={busy}
          isLoading={busy}
          onClick={() => setConfirming(true)}
        >
          {approveLabel}
        </Button>
        {canReject ? (
          <Button
            size="lg"
            variant="destructive"
            isDisabled={busy}
            onClick={() => send(false)}
          >
            {rejectLabel}
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <OrderConfirm
          title={approveLabel}
          text={confirmApprove}
          confirmText={approveLabel}
          destructive={
            decision.kind === "approval" && decision.approval === "Cancellation"
          }
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            send(true);
          }}
        />
      ) : null}
    </li>
  );
}

/** «Pending your decision»: only for an approver, only what that person can sign. */
export function OrderDecisionPanel() {
  const { t } = useLingui();
  const {
    approver,
    pendingDownPayments,
    steps,
    cancellation,
    taxesDownPayment
  } = useOrderRecord();

  const stepLabel = (step: OrderApprovalStep) =>
    step === "Supply"
      ? t({ message: "Authorize supply", context: "order" })
      : step === "Production"
        ? t({ message: "Authorize production", context: "order" })
        : t({ message: "Authorize delivery", context: "order" });

  const downPaymentTitle = (amount: number) => {
    const total = formatMoney(
      amount,
      "en-US",
      "USD",
      DEFAULT_CURRENCY_DECIMALS
    );
    return t({ message: `Down payment of ${total}`, context: "order" });
  };

  // A production order takes neither, but its cancellation is still decided here.
  const signable = taxesDownPayment
    ? steps.filter(
        (step) =>
          approver[step.step] &&
          (step.state === "ready" || step.state === "pending")
      )
    : [];
  const downPayments =
    taxesDownPayment && approver.Supply ? pendingDownPayments : [];
  const cancelling = approver.Cancellation ? cancellation : null;
  if (signable.length === 0 && downPayments.length === 0 && !cancelling) {
    return null;
  }

  return (
    <Card className="border-amber-300">
      <CardHeader className="border-b bg-transparent">
        <CardTitle>
          {t({ message: "Pending your decision", context: "order" })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col divide-y">
          {downPayments.map((payment) => (
            <DecisionRow
              key={payment.id}
              title={downPaymentTitle(payment.amount)}
              decision={{ kind: "downPayment", id: payment.id }}
              canReject
              notesRequiredToApprove={false}
              approveLabel={t({ message: "Validate", context: "order" })}
              rejectLabel={t({ message: "Reject", context: "order" })}
              confirmApprove={t({
                message: "Validating accepts this down payment for the order.",
                context: "order"
              })}
            />
          ))}
          {signable.map((step) => (
            <DecisionRow
              key={step.step}
              title={stepLabel(step.step)}
              detail={step.request?.requestNotes}
              decision={{ kind: "approval", approval: step.step }}
              canReject={step.state === "pending"}
              notesRequiredToApprove={step.step === "Delivery"}
              approveLabel={stepLabel(step.step)}
              rejectLabel={t({ message: "Reject", context: "order" })}
              confirmApprove={t({
                message: "This authorization is final for the order.",
                context: "order"
              })}
            />
          ))}
          {cancelling ? (
            <DecisionRow
              key={cancelling.id}
              title={t({ message: "Cancellation request", context: "order" })}
              detail={cancelling.requestNotes}
              decision={{ kind: "approval", approval: "Cancellation" }}
              canReject
              notesRequiredToApprove={false}
              approveLabel={t({
                message: "Approve cancellation",
                context: "order"
              })}
              rejectLabel={t({ message: "Reject", context: "order" })}
              confirmApprove={t({
                message: "Approving cancels the order. This cannot be undone.",
                context: "order"
              })}
            />
          ) : null}
        </ul>
      </CardContent>
    </Card>
  );
}
