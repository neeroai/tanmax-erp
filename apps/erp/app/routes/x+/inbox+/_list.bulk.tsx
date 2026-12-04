// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { type ActionFunctionArgs, data } from "react-router";
import * as models from "~/modules/inbox/inbox.models";

/**
 * The bulk actions of the inbox list: one request per action, with every id.
 * The body is JSON: `{ intent, conversationIds, assignee? }`. The answer is
 * `{ success, intent, done, skipped }`: how many rows changed and how many
 * the server left as they were; a refusal comes back as the service error.
 */
export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request);

  const body = await request.json().catch(() => null);
  const intent = (body as { intent?: unknown } | null)?.intent;

  const invalid = (message: string) =>
    data({ success: false, message }, { status: 400 });

  switch (intent) {
    case "assign": {
      const input = models.assignConversationsValidator.safeParse(body);
      if (!input.success) return invalid("Pick who to assign to");
      const result = await api.inbox.assignConversations(input.data);
      return result.error
        ? result
        : moved("assign", result.data.moved, result.data.skipped);
    }
    case "take": {
      const input = models.takeConversationsValidator.safeParse(body);
      if (!input.success) return invalid("Pick the conversations");
      const result = await api.inbox.takeConversations(input.data);
      return result.error
        ? result
        : moved("take", result.data.moved, result.data.skipped);
    }
    case "close": {
      const input = models.closeConversationsValidator.safeParse(body);
      if (!input.success) return invalid("Pick the conversations");
      const result = await api.inbox.closeConversations(input.data);
      return result.error
        ? result
        : moved("close", result.data.moved, result.data.skipped);
    }
    case "spam": {
      const input = models.markSpamValidator.safeParse(body);
      if (!input.success) return invalid("Pick the conversations");
      const result = await api.inbox.markConversationsSpam(input.data);
      return result.error
        ? result
        : moved("spam", result.data.moved, result.data.skipped);
    }
    case "notSpam": {
      const input = models.notSpamValidator.safeParse(body);
      if (!input.success) return invalid("Pick the conversations");
      const result = await api.inbox.markConversationsNotSpam(input.data);
      return result.error
        ? result
        : moved("notSpam", result.data.moved, result.data.skipped);
    }
    case "restore": {
      const input = models.restoreAssigneesValidator.safeParse(body);
      if (!input.success) return invalid("Nothing to undo");
      const result = await api.inbox.restoreConversationAssignees(input.data);
      return result.error
        ? result
        : moved("restore", result.data.moved, result.data.skipped);
    }
    case "read": {
      const input = models.markReadValidator.safeParse(body);
      if (!input.success) return invalid("Pick the conversations");
      const result = await api.inbox.markConversationsRead(input.data);
      return result.error
        ? result
        : {
            success: true,
            intent: "read",
            done: result.data.marked.length,
            skipped:
              input.data.conversationIds.length - result.data.marked.length
          };
    }
    default:
      return invalid("Unknown action");
  }
}

function moved(intent: string, done: string[], skipped: string[]) {
  return {
    success: true,
    intent,
    done: done.length,
    skipped: skipped.length,
    ids: done
  };
}
