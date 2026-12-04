// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ShortcutInput } from "@carbon/react";
import { useShortcutKeyMap } from "@carbon/react";
import { useMemo } from "react";

/**
 * The keys of the inbox list. Single keys, Gmail-style: they never act inside a
 * text field (`useShortcutKeyMap` skips editable targets and open dialogs).
 */
export const INBOX_LIST_SHORTCUTS = {
  next: "j",
  previous: "k",
  open: "enter",
  select: "x",
  close: "e",
  spam: "shift+1",
  search: "slash",
  clear: "escape"
} as const satisfies Record<string, ShortcutInput>;

type Handlers = {
  next: () => void;
  previous: () => void;
  open: () => void;
  select: () => void;
  close: () => void;
  spam: () => void;
  search: () => void;
  clear: () => void;
};

/** Binds the list's keys to the list's actions. `?` is the app-wide help overlay's. */
export function useInboxShortcuts(handlers: Handlers, disabled = false) {
  const entries = useMemo(
    () => [
      { shortcut: INBOX_LIST_SHORTCUTS.next, action: handlers.next },
      { shortcut: INBOX_LIST_SHORTCUTS.previous, action: handlers.previous },
      {
        shortcut: INBOX_LIST_SHORTCUTS.open,
        action: (event: KeyboardEvent) => {
          // Enter on a focused button or link is that control's own.
          const target = event.target as HTMLElement | null;
          if (target?.closest("a, button, [role=menuitem], [role=checkbox]")) {
            return;
          }
          handlers.open();
        }
      },
      { shortcut: INBOX_LIST_SHORTCUTS.select, action: handlers.select },
      { shortcut: INBOX_LIST_SHORTCUTS.close, action: handlers.close },
      { shortcut: INBOX_LIST_SHORTCUTS.spam, action: handlers.spam },
      { shortcut: INBOX_LIST_SHORTCUTS.search, action: handlers.search },
      { shortcut: INBOX_LIST_SHORTCUTS.clear, action: handlers.clear }
    ],
    [handlers]
  );
  useShortcutKeyMap(entries, { disabled });
}
