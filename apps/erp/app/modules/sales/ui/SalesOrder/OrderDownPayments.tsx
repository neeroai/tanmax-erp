// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  useViewport
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatDate,
  formatDateTime,
  formatMoney
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { LuPlus } from "react-icons/lu";
import { useCompanyToday } from "~/hooks";
import { path } from "~/utils/path";
import {
  parseDownPaymentAmount,
  RECEIPT_MIME_TYPES,
  receiptRefusal
} from "../../orders.tanmax.reglas";
import { useOrderAction } from "./useOrderAction";
import { useOrderRecord, usePersonName } from "./useOrderRecord";

const usd = (amount: number) =>
  formatMoney(amount, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

/** «Register down payment»: amount, date and the receipt, checked again on the server. */
export function RegisterDownPaymentDialog({
  open,
  onClose
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <RegisterDownPaymentForm onClose={onClose} />
      </ModalContent>
    </Modal>
  );
}

// Mounted only while the dialog is open, so each opening starts clean.
function RegisterDownPaymentForm({ onClose }: { onClose: () => void }) {
  const { t } = useLingui();
  const { orderId } = useOrderRecord();
  const today = useCompanyToday();
  const [clientRefusal, setClientRefusal] = useState<string | null>(null);
  const { fetcher, refusal } = useOrderAction(onClose);

  const check = (form: HTMLFormElement): string | null => {
    const data = new FormData(form);
    if (parseDownPaymentAmount(data.get("amount")) === null) {
      return t({
        message: "Type an amount above zero, with up to two decimals",
        context: "order"
      });
    }
    if (!data.get("paymentDate")) {
      return t({ message: "Pick the payment date", context: "order" });
    }
    const file = data.get("receipt");
    if (!(file instanceof File) || file.size === 0) {
      return t({ message: "Attach the receipt", context: "order" });
    }
    return receiptRefusal(file)
      ? t({
          message: "The receipt must be a PDF or an image up to 4 MB",
          context: "order"
        })
      : null;
  };

  return (
    <fetcher.Form
      method="post"
      encType="multipart/form-data"
      action={path.to.salesOrderRegisterDownPayment(orderId)}
      onSubmit={(event) => {
        const problem = check(event.currentTarget);
        setClientRefusal(problem);
        if (problem) event.preventDefault();
      }}
    >
      <ModalHeader>
        <ModalTitle>
          {t({ message: "Register down payment", context: "order" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div className="flex min-w-0 flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="down-payment-amount">
              {t({ message: "Amount (USD)", context: "order" })}
            </Label>
            <Input
              id="down-payment-amount"
              name="amount"
              inputMode="decimal"
              autoComplete="off"
              className="min-h-11"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="down-payment-date">
              {t({ message: "Payment date", context: "order" })}
            </Label>
            <Input
              id="down-payment-date"
              name="paymentDate"
              type="date"
              defaultValue={today.toString()}
              className="min-h-11"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="down-payment-receipt">
              {t({ message: "Receipt", context: "order" })}
            </Label>
            <Input
              id="down-payment-receipt"
              name="receipt"
              type="file"
              accept={RECEIPT_MIME_TYPES.join(",")}
              className="min-h-11"
            />
            <span className="text-xs text-muted-foreground">
              {t({
                message: "PDF, JPEG, PNG or WebP, up to 4 MB",
                context: "order"
              })}
            </span>
          </div>
          {clientRefusal || refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {clientRefusal ?? refusal}
            </p>
          ) : null}
        </div>
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="secondary" size="lg" onClick={onClose}>
          {t({ message: "Cancel", context: "order" })}
        </Button>
        <Button
          type="submit"
          size="lg"
          isLoading={fetcher.state !== "idle"}
          isDisabled={fetcher.state !== "idle"}
        >
          {t({ message: "Register down payment", context: "order" })}
        </Button>
      </ModalFooter>
    </fetcher.Form>
  );
}

/** The order's down payments: amount, date, author, state and reason, with the receipt link. */
export function OrderDownPayments() {
  const { t, i18n } = useLingui();
  const { downPayments, taxesDownPayment, orderId } = useOrderRecord();
  const { isPhone } = useViewport();
  const personName = usePersonName();
  const [registering, setRegistering] = useState(false);

  if (!taxesDownPayment) return null;

  const stateLabel = (status: string) =>
    status === "Validated"
      ? t({ message: "Validated", context: "order" })
      : status === "Rejected"
        ? t({ message: "Rejected", context: "order" })
        : t({ message: "Pending", context: "order" });
  const stateClass = (status: string) =>
    status === "Validated"
      ? "bg-emerald-100 text-emerald-800"
      : status === "Rejected"
        ? "bg-red-100 text-red-800"
        : "bg-amber-100 text-amber-800";

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between border-b bg-transparent">
        <CardTitle>
          {t({ message: "Down payments", context: "order" })}
        </CardTitle>
        {isPhone ? null : (
          <CardAction className="p-0 pr-0">
            <Button
              variant="secondary"
              leftIcon={<LuPlus />}
              onClick={() => setRegistering(true)}
            >
              {t({ message: "Register down payment", context: "order" })}
            </Button>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        {downPayments.length === 0 ? (
          <p className="pt-4 text-sm text-muted-foreground">
            {t({ message: "No down payment registered yet", context: "order" })}
          </p>
        ) : (
          <ul className="flex flex-col divide-y pt-2">
            {downPayments.map((payment) => (
              <li
                key={payment.id}
                className="flex min-w-0 flex-col gap-1 py-3 text-sm"
              >
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-bold">
                    {usd(payment.amount)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${stateClass(payment.status)}`}
                  >
                    {stateLabel(payment.status)}
                  </span>
                </div>
                <div className="min-w-0 break-words text-muted-foreground">
                  {formatDate(payment.paymentDate, undefined, i18n.locale)}
                  {" · "}
                  {personName(payment.createdBy)}
                  {" · "}
                  {formatDateTime(payment.createdAt, i18n.locale)}
                </div>
                {payment.status !== "Pending" ? (
                  <div className="min-w-0 break-words text-xs text-muted-foreground">
                    {personName(payment.decisionBy)}
                    {payment.decisionAt
                      ? ` · ${formatDateTime(payment.decisionAt, i18n.locale)}`
                      : ""}
                    {payment.decisionNotes ? ` · ${payment.decisionNotes}` : ""}
                  </div>
                ) : null}
                <a
                  href={path.to.file.salesOrderReceipt(orderId, payment.id)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 w-fit items-center text-sm text-primary underline-offset-4 hover:underline"
                >
                  {t({ message: "Receipt", context: "order" })}
                </a>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <RegisterDownPaymentDialog
        open={registering}
        onClose={() => setRegistering(false)}
      />
    </Card>
  );
}
