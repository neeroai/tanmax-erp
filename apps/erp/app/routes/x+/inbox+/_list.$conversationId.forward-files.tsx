// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { forwardFilesForm } from "~/modules/inbox/inbox.models";

/** Forward files of the conversation by email, as a new email conversation. */
export async function action(args: ActionFunctionArgs) {
  const { conversationId } = args.params;
  if (!conversationId) throw new Error("Could not find conversationId");
  const input = await validator(forwardFilesForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request);
  return api.inbox.forwardConversationFiles({
    conversationId,
    attachmentIds: input.data.attachmentIds ?? [],
    to: input.data.to ?? [],
    subject: input.data.subject ?? "",
    body: input.data.body ?? ""
  });
}
