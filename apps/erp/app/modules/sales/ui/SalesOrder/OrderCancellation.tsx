// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Textarea
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { path } from "~/utils/path";
import { MEASURE_MISMATCH_REASON } from "../../orders.tanmax.reglas";
import { useOrderAction } from "./useOrderAction";
import { useOrderRecord } from "./useOrderRecord";

/**
 * Files a cancellation request. With `measureMismatch` the reason is the fixed
 * one and the person only confirms; otherwise the reason is typed and required.
 */
export function RequestCancellationDialog({
  open,
  onClose,
  measureMismatch = false
}: {
  open: boolean;
  onClose: () => void;
  measureMismatch?: boolean;
}) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <RequestCancellationForm
          onClose={onClose}
          measureMismatch={measureMismatch}
        />
      </ModalContent>
    </Modal>
  );
}

// Mounted only while the dialog is open, so each opening starts clean.
function RequestCancellationForm({
  onClose,
  measureMismatch
}: {
  onClose: () => void;
  measureMismatch: boolean;
}) {
  const { t } = useLingui();
  const { orderId } = useOrderRecord();
  const { fetcher, refusal } = useOrderAction(onClose);
  const [reason, setReason] = useState("");
  const [missing, setMissing] = useState(false);

  return (
    <fetcher.Form
      method="post"
      action={path.to.salesOrderRequestCancellation(orderId)}
      onSubmit={(event) => {
        if (!measureMismatch && !reason.trim()) {
          event.preventDefault();
          setMissing(true);
        }
      }}
    >
      <ModalHeader>
        <ModalTitle>
          {measureMismatch
            ? t({ message: "Measure does not match", context: "order" })
            : t({ message: "Request cancellation", context: "order" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <div className="flex min-w-0 flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            {t({
              message:
                "The order stays as it is until an approver accepts the request.",
              context: "order"
            })}
          </p>
          {measureMismatch ? (
            <>
              <input
                type="hidden"
                name="reason"
                value={MEASURE_MISMATCH_REASON}
              />
              <p className="text-sm">
                {t({
                  message:
                    "The cancellation is filed as: the measure does not match.",
                  context: "order"
                })}
              </p>
            </>
          ) : (
            <Textarea
              name="reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t({
                message: "Why is the order cancelled?",
                context: "order"
              })}
              aria-label={t({ message: "Reason", context: "order" })}
              rows={4}
              maxLength={2000}
            />
          )}
          {missing && !reason.trim() ? (
            <p role="alert" className="text-sm text-destructive">
              {t({ message: "A reason is required", context: "order" })}
            </p>
          ) : null}
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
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
          variant="destructive"
          size="lg"
          isLoading={fetcher.state !== "idle"}
          isDisabled={fetcher.state !== "idle"}
        >
          {t({ message: "Request cancellation", context: "order" })}
        </Button>
      </ModalFooter>
    </fetcher.Form>
  );
}
