// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Modal,
  ModalBody,
  ModalContent,
  ModalDescription,
  ModalHeader,
  ModalTitle,
  ShortcutHelpKeys
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { INBOX_LIST_SHORTCUTS } from "./useInboxShortcuts";

/** The keys of the inbox list. They never act inside a text field. */
export default function ShortcutsDialog({
  open,
  onOpenChange
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useLingui();
  const rows = [
    { keys: INBOX_LIST_SHORTCUTS.next, label: t`Next conversation` },
    { keys: INBOX_LIST_SHORTCUTS.previous, label: t`Previous conversation` },
    { keys: INBOX_LIST_SHORTCUTS.open, label: t`Open the conversation` },
    { keys: INBOX_LIST_SHORTCUTS.select, label: t`Select the conversation` },
    { keys: INBOX_LIST_SHORTCUTS.close, label: t`Close the conversation` },
    { keys: INBOX_LIST_SHORTCUTS.spam, label: t`Mark as spam` },
    { keys: INBOX_LIST_SHORTCUTS.search, label: t`Search` },
    { keys: INBOX_LIST_SHORTCUTS.clear, label: t`Clear the selection` }
  ];
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>{t`Keyboard shortcuts`}</ModalTitle>
          <ModalDescription>
            {t`They act on the selected conversations, or on the highlighted one. They never act inside a text field.`}
          </ModalDescription>
        </ModalHeader>
        <ModalBody>
          <dl className="flex flex-col gap-2 text-sm">
            {rows.map((row) => (
              <div
                key={row.label}
                className="flex items-center justify-between gap-4"
              >
                <dt>{row.label}</dt>
                <dd>
                  <ShortcutHelpKeys shortcut={row.keys} />
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between gap-4 text-muted-foreground">
              <dt>{t`Shift-click a checkbox`}</dt>
              <dd>{t`Select a range`}</dd>
            </div>
          </dl>
        </ModalBody>
      </ModalContent>
    </Modal>
  );
}
