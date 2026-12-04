// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { accountIntentForm } from "~/modules/inbox/inbox.models";
import AccountsSettings from "~/modules/inbox/ui/Settings/AccountsSettings";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.settings": "View" });
  const accounts = await api.inbox.listInboxAccounts({});
  if (accounts.error)
    throw new Response("The accounts could not be read.", { status: 500 });
  return { accounts: accounts.data };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(accountIntentForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { intent, id, channel, address, label, ...flags } = input.data;
  const { api } = await authorize(args.request);
  const result =
    intent === "delete"
      ? await api.inbox.deleteInboxAccount({ id: id ?? "" })
      : await api.inbox.upsertInboxAccount({
          id,
          channel: channel ?? "Email",
          address: address ?? "",
          label: label ?? "",
          ...flags
        });
  return respond(args.request, result).redirect(path.to.inboxSettingsAccounts, {
    message: intent === "delete" ? "Account deleted" : "Account saved"
  });
}

export default function AccountsRoute() {
  const { accounts } = useLoaderData<typeof loader>();
  return <AccountsSettings accounts={accounts} />;
}
