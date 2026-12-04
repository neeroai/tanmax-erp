// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";

/** The approved WhatsApp templates of the number this conversation is on, for the composer's picker. */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "Edit" });
  const { conversationId } = params;
  if (!conversationId) throw new Error("Could not find conversationId");
  return api.inbox.listInboxWhatsappTemplates({ conversationId });
}
