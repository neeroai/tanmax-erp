// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  HStack,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";

/** Asks before a suggested text (a forward, an AI draft) replaces what the person already wrote. */
export default function ReplaceDraftDialog({
  open,
  onReplace,
  onClose
}: {
  open: boolean;
  onReplace: () => void;
  onClose: () => void;
}) {
  const { t } = useLingui();
  return (
    <Modal open={open} onOpenChange={(next) => !next && onClose()}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{t`Replace what you wrote?`}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <p className="text-sm text-muted-foreground">
            <Trans>
              The text, files and recipients you have now will be lost.
            </Trans>
          </p>
        </ModalBody>
        <ModalFooter>
          <HStack>
            <Button onClick={onReplace}>
              <Trans>Replace</Trans>
            </Button>
            <Button variant="solid" autoFocus onClick={onClose}>
              <Trans>Cancel</Trans>
            </Button>
          </HStack>
        </ModalFooter>
      </ModalContent>
    </Modal>
  );
}
