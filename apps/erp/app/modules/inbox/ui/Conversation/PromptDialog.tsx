// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  Textarea
} from "@carbon/react";
import { Trans } from "@lingui/react/macro";
import { useState } from "react";

type PromptDialogProps = {
  open: boolean;
  title: string;
  description?: string;
  label: string;
  submitLabel: string;
  /** Characters the text needs (trimmed). 0 makes it optional. */
  min: number;
  max: number;
  isPending?: boolean;
  onSubmit: (text: string) => void;
  onClose: () => void;
};

/** Asks for a short text (a reason, what was delivered) before a ticket write. */
export default function PromptDialog({
  open,
  onClose,
  ...props
}: PromptDialogProps) {
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <PromptBody onClose={onClose} {...props} />
      </ModalContent>
    </Modal>
  );
}

function PromptBody({
  title,
  description,
  label,
  submitLabel,
  min,
  max,
  isPending,
  onSubmit,
  onClose
}: Omit<PromptDialogProps, "open">) {
  const [text, setText] = useState("");
  const length = text.trim().length;
  const valid = length >= min && length <= max;
  return (
    <>
      <ModalHeader>
        <ModalTitle>{title}</ModalTitle>
        {description && <ModalDescription>{description}</ModalDescription>}
      </ModalHeader>
      <ModalBody>
        <label
          className="mb-1 block text-sm font-medium"
          htmlFor="inbox-prompt"
        >
          {label}
        </label>
        <Textarea
          id="inbox-prompt"
          value={text}
          rows={4}
          autoFocus
          maxLength={max}
          onChange={(e) => setText(e.target.value)}
        />
        <p className="mt-1 text-xs text-muted-foreground tabular-nums">
          {length}/{max}
        </p>
      </ModalBody>
      <ModalFooter>
        <HStack>
          <Button
            isDisabled={!valid}
            isLoading={isPending}
            onClick={() => onSubmit(text.trim())}
          >
            {submitLabel}
          </Button>
          <Button variant="solid" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
        </HStack>
      </ModalFooter>
    </>
  );
}
