// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useAction } from "@carbon/query";
import { toast } from "@carbon/react";
import { path } from "~/utils/path";
import type { ticketIntents } from "../../inbox.models";

export type TicketIntent = (typeof ticketIntents)[number];

/**
 * Manual `FormData` submissions bypass `<ValidatedForm>`, so 422 `fieldErrors`
 * from `validator(...).request(args)` are skipped by `useAction`'s
 * `onSuccess`/`onError` and must be surfaced from `onSettled`.
 */
export function toastFieldError(data: unknown): void {
  if (data == null || typeof data !== "object") return;
  const { fieldErrors } = data as { fieldErrors?: unknown };
  if (fieldErrors == null || typeof fieldErrors !== "object") return;
  const first = Object.values(fieldErrors).find(
    (message): message is string =>
      typeof message === "string" && message.length > 0
  );
  if (first) toast.error(first);
}

/** One write of the ticket panel: posts `intent` and its fields to the conversation's ticket action. */
export function useTicketAction(
  conversationId: string,
  options?: { onSuccess?: () => void }
) {
  const action = useAction({
    onSuccess: options?.onSuccess,
    onSettled: toastFieldError
  });
  const submit = (
    intent: TicketIntent,
    fields: Record<string, string | null | undefined> = {}
  ) => {
    const form = new FormData();
    form.set("intent", intent);
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null) form.set(key, value);
    }
    action.submit(form, {
      method: "post",
      action: path.to.inboxConversationTicket(conversationId)
    });
  };
  return { submit, isPending: action.isPending };
}
