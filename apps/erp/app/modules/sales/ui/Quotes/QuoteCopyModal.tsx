// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  toast
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useEffect, useState } from "react";
import { useFetcher, useNavigate } from "react-router";
import { Customer, CustomerContact, Submit } from "~/components/Form";
import { path } from "~/utils/path";
import { copyQuoteValidator } from "../../quotes.tanmax.copia";

type Result =
  | { success: false; message: string }
  | { success: true; newQuoteId: string };

/** «Copiar a otro cliente» (COT-B16): asks who the copy is for, and opens it. */
export default function QuoteCopyModal({
  quoteId,
  open,
  onClose
}: {
  quoteId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const fetcher = useFetcher<Result>();
  const [customerId, setCustomerId] = useState<string>();

  useEffect(() => {
    if (fetcher.state !== "idle" || !fetcher.data) return;
    if (fetcher.data.success) {
      toast.success(t({ message: "Quote copied", context: "quote" }));
      onClose();
      navigate(path.to.quoteDetails(fetcher.data.newQuoteId));
    } else {
      toast.error(t({ message: "Could not copy the quote", context: "quote" }));
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [fetcher.state, fetcher.data]);

  return (
    <Modal open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <ModalContent>
        <ValidatedForm
          method="post"
          action={path.to.quoteCopy(quoteId)}
          validator={copyQuoteValidator}
          fetcher={fetcher}
          defaultValues={{ customerId: "" }}
        >
          <ModalHeader>
            <ModalTitle>
              <Trans context="quote">Copy to another customer</Trans>
            </ModalTitle>
            <ModalDescription>
              <Trans context="quote">
                The same line items and prices in a new draft, with its own
                folio and follow-up. Nothing is measured again.
              </Trans>
            </ModalDescription>
          </ModalHeader>
          <ModalBody>
            <div className="flex flex-col gap-4">
              <Customer
                name="customerId"
                label={t({ message: "Customer", context: "quote" })}
                onChange={(next) => setCustomerId(next?.value)}
              />
              <CustomerContact
                key={customerId}
                name="customerContactId"
                isOptional
                label={t({ message: "Requester", context: "quote" })}
                customer={customerId}
              />
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
            <Submit>
              <Trans context="quote">Copy quote</Trans>
            </Submit>
          </ModalFooter>
        </ValidatedForm>
      </ModalContent>
    </Modal>
  );
}
