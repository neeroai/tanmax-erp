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
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { path } from "~/utils/path";
import { useVisitAction } from "./useVisitAction";

type VisitDialogProps = {
  open: boolean;
  onClose: () => void;
  visitId: string;
  title: string;
  text?: string;
  submitLabel: string;
  /** Sent with the form. */
  fields: Record<string, string>;
  /** The text box: its form field and whether it can be left empty. */
  note?: { name: string; label: string; required: boolean };
  destructive?: boolean;
  children?: ReactNode;
};

function useReleaseDialog(
  response: unknown,
  isSubmitting: boolean,
  busy: boolean,
  previousResponse: { current: unknown },
  onBusyChange: (busy: boolean) => void
) {
  useEffect(() => {
    if (
      busy &&
      response &&
      response !== previousResponse.current &&
      !isSubmitting
    )
      onBusyChange(false);
  }, [response, isSubmitting, busy, previousResponse, onBusyChange]);
}

/** Asks before an action on a visit, with the note it needs. */
export function VisitDialog({ open, onClose, ...props }: VisitDialogProps) {
  const [busy, setBusy] = useState(false);
  const close = () => {
    setBusy(false);
    onClose();
  };
  return (
    <Modal
      open={open}
      onOpenChange={busy ? undefined : (next) => !next && close()}
    >
      <ModalContent>
        <VisitDialogForm
          onClose={close}
          busy={busy}
          onBusyChange={setBusy}
          {...props}
        />
      </ModalContent>
    </Modal>
  );
}

// Mounted only while the dialog is open, so each opening starts clean.
function VisitDialogForm({
  onClose,
  busy,
  onBusyChange,
  visitId,
  title,
  text,
  submitLabel,
  fields,
  note,
  destructive = false,
  children
}: Omit<VisitDialogProps, "open"> & {
  busy: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const { t } = useLingui();
  const { fetcher, isSubmitting, refusal } = useVisitAction(onClose);
  const [value, setValue] = useState("");
  const [missing, setMissing] = useState(false);
  const previousResponse = useRef<unknown>(null);

  useReleaseDialog(
    fetcher.data,
    isSubmitting,
    busy,
    previousResponse,
    onBusyChange
  );

  return (
    <fetcher.Form
      method="post"
      action={path.to.serviceVisitAction(visitId)}
      onSubmit={(event) => {
        if (note?.required && !value.trim()) {
          event.preventDefault();
          setMissing(true);
          return;
        }
        previousResponse.current = fetcher.data;
        onBusyChange(true);
      }}
    >
      {Object.entries(fields).map(([name, fieldValue]) => (
        <input key={name} type="hidden" name={name} value={fieldValue} />
      ))}
      <ModalHeader>
        <ModalTitle>{title}</ModalTitle>
      </ModalHeader>
      <ModalBody>
        <fieldset
          disabled={busy || isSubmitting}
          className="flex min-w-0 flex-col gap-3"
        >
          {text ? (
            <p className="text-sm text-muted-foreground">{text}</p>
          ) : null}
          {children}
          {note ? (
            <Textarea
              name={note.name}
              value={value}
              onChange={(event) => setValue(event.target.value)}
              aria-label={note.label}
              placeholder={note.label}
              rows={4}
              maxLength={2000}
            />
          ) : null}
          {missing && !value.trim() ? (
            <p role="alert" className="text-sm text-destructive">
              {t({ message: "Reason is required", context: "visit" })}
            </p>
          ) : null}
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </fieldset>
      </ModalBody>
      <ModalFooter>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          onClick={onClose}
          isDisabled={busy || isSubmitting}
        >
          {t({ message: "Back", context: "visit" })}
        </Button>
        <Button
          type="submit"
          variant={destructive ? "destructive" : "primary"}
          size="lg"
          isLoading={busy || isSubmitting}
          isDisabled={busy || isSubmitting}
        >
          {submitLabel}
        </Button>
      </ModalFooter>
    </fetcher.Form>
  );
}
