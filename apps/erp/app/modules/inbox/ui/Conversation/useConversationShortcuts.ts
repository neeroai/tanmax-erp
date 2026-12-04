// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ShortcutInput } from "@carbon/react";
import { useShortcutKeyMap } from "@carbon/react";

/** The keys of an open conversation. */
export const CONVERSATION_SHORTCUTS = {
  reply: "r",
  replyAll: "shift+r",
  note: "n",
  markUnread: "u"
} as const satisfies Record<string, ShortcutInput>;

/** R reply, Shift+R reply all, N internal note, U mark unread. Inert while typing in a field or with a dialog open. */
export function useConversationShortcuts(handlers: {
  onReply: () => void;
  onReplyAll: () => void;
  onNote: () => void;
  onMarkUnread: () => void;
  disabled?: boolean;
}) {
  useShortcutKeyMap(
    [
      { shortcut: CONVERSATION_SHORTCUTS.reply, action: handlers.onReply },
      {
        shortcut: CONVERSATION_SHORTCUTS.replyAll,
        action: handlers.onReplyAll
      },
      { shortcut: CONVERSATION_SHORTCUTS.note, action: handlers.onNote },
      {
        shortcut: CONVERSATION_SHORTCUTS.markUnread,
        action: handlers.onMarkUnread
      }
    ],
    { disabled: handlers.disabled }
  );
}
