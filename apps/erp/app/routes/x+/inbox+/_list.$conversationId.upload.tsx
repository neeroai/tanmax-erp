// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { TEMP_STAGING_BUCKET } from "@carbon/files";
import { validator } from "@carbon/form";
import { getLogger } from "@carbon/logger";
import { nanoid } from "nanoid";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { stageUploadForm } from "~/modules/inbox/inbox.models";
import { storageFileName } from "~/modules/inbox/inbox.utils";

const logger = getLogger("erp", "inbox-upload");

/**
 * Mints a signed upload URL so the browser sends a large file of a reply or
 * note straight to storage (a hosted target caps the request body at 4.5 MB).
 * The send or note action reads the staged file back and removes it.
 */
export async function action(args: ActionFunctionArgs) {
  const { client, companyId } = await authorize(args.request, {
    "inbox.conversations": "Edit"
  });
  if (args.request.method !== "POST") {
    throw new Response("Method not allowed", { status: 405 });
  }
  const { conversationId } = args.params;
  if (!conversationId) throw new Error("Could not find conversationId");
  const input = await validator(stageUploadForm).request(args);
  if ("invalid" in input) return input.invalid;

  const conversation = await client
    .from("inboxConversation")
    .select("id")
    .eq("id", conversationId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (conversation.error) {
    logger.error("Failed to read the conversation of an upload", {
      companyId,
      conversationId,
      error: conversation.error
    });
    throw new Response("Could not read the conversation", { status: 500 });
  }
  if (!conversation.data) throw new Response("Not found", { status: 404 });

  // Service role: `temp-staging` RLS only admits `${companyId}/models/...`; the
  // permission and conversation checks above gate this route.
  const path = `${companyId}/inbox/${nanoid()}/${storageFileName(input.data.name)}`;
  const signed = await getCarbonServiceRole()
    .storage.from(TEMP_STAGING_BUCKET)
    .createSignedUploadUrl(path);
  if (signed.error) {
    logger.error("Failed to create inbox upload URL", {
      companyId,
      error: signed.error
    });
    return data(
      { success: false, message: "Could not prepare the upload" },
      { status: 500 }
    );
  }
  return { path: signed.data.path, token: signed.data.token };
}
