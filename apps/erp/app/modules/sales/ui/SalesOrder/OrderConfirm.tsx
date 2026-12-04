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
  ModalTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";

/** Asks before a final or destructive action; the action itself is the caller's. */
export function OrderConfirm({
  title,
  text,
  confirmText,
  destructive = false,
  onConfirm,
  onCancel
}: {
  title: string;
  text: string;
  confirmText: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useLingui();
  return (
    <Modal open onOpenChange={(open) => !open && onCancel()}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{title}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <p className="text-sm text-muted-foreground">{text}</p>
        </ModalBody>
        <ModalFooter>
          <Button variant="secondary" size="lg" onClick={onCancel}>
            {t({ message: "Cancel", context: "order" })}
          </Button>
          <Button
            size="lg"
            variant={destructive ? "destructive" : "primary"}
            onClick={onConfirm}
          >
            {confirmText}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
