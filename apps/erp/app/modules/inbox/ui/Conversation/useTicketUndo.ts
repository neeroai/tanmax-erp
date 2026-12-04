// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction } from "@carbon/query";
import { path } from "~/utils/path";

/** Cancels a reply that is still inside its undo window. */
export function useTicketUndo(conversationId: string) {
  const action = useAction();
  return {
    isPending: action.isPending,
    submit: (messageId: string) => {
      const form = new FormData();
      form.set("messageId", messageId);
      action.submit(form, {
        method: "post",
        action: path.to.inboxConversationUndo(conversationId)
      });
    }
  };
}
