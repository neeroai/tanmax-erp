// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { noteForm } from "~/modules/inbox/inbox.models";
import { readUploads } from "~/modules/inbox/inbox.service";
import { parseStagedFiles } from "~/modules/inbox/inbox.utils";

/** An internal note on the conversation or one of its cases: small files ride in the multipart form, large ones were staged first. */
export async function action(args: ActionFunctionArgs) {
  const { api } = await authorize(args.request, {
    "inbox.conversations": "Edit"
  });
  const { conversationId } = args.params;
  if (!conversationId) throw new Error("Could not find conversationId");
  const input = await validator(noteForm).request(args);
  if ("invalid" in input) return input.invalid;
  const stagedFiles = parseStagedFiles(input.data.stagedFiles);
  if (!stagedFiles) {
    return data(
      { success: false, message: "The staged files are not valid" },
      { status: 400 }
    );
  }
  const files = await readUploads(input.data.files);
  return api.inbox.addConversationNote({
    conversationId,
    caseId: input.data.caseId,
    body: input.data.body ?? "",
    files,
    stagedFiles
  });
}
