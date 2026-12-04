// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { redirectExternal } from "@carbon/utils";
import type { LoaderFunctionArgs } from "react-router";

/** An attachment of the conversation: sends the browser to a short-lived link to the file. */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "View" });
  const { conversationId, attachmentId } = params;
  if (!conversationId || !attachmentId) {
    throw new Response("The file could not be found.", { status: 404 });
  }
  const result = await api.inbox.getConversationAttachmentUrl({
    conversationId,
    attachmentId
  });
  if (result.error) {
    throw new Response("The file could not be found.", { status: 404 });
  }
  throw redirectExternal(result.data.url);
}
