// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { useRouteDialog } from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useCompanyToday } from "~/hooks";
import { internalTicketForm } from "~/modules/inbox/inbox.models";
import { readUploads } from "~/modules/inbox/inbox.service";
import NewTicketForm from "~/modules/inbox/ui/Conversation/NewTicketForm";
import { newRecordMeta } from "~/utils/meta";
import { path } from "~/utils/path";

export const meta = newRecordMeta("Ticket");

export async function loader({ request }: LoaderFunctionArgs) {
  await authorize(request, { "inbox.conversations": "Edit" });
  return null;
}

export async function action(args: ActionFunctionArgs) {
  const { api } = await authorize(args.request, {
    "inbox.conversations": "Edit"
  });
  const input = await validator(internalTicketForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { files, ...rest } = input.data;
  const result = await api.inbox.createInternalTicket({
    ...rest,
    files: await readUploads(files)
  });
  return respond(args.request, result).redirect(
    result.data ? path.to.inboxConversation(result.data.id) : path.to.inbox,
    { message: "Ticket created" }
  );
}

export default function NewTicketRoute() {
  const dialog = useRouteDialog();
  const today = useCompanyToday();
  return (
    <NewTicketForm open={dialog.open} onClose={dialog.close} today={today} />
  );
}
