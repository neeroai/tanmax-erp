// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { generalSettingsForm } from "~/modules/inbox/inbox.models";
import GeneralSettingsForm from "~/modules/inbox/ui/Settings/GeneralSettingsForm";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.settings": "View" });
  const settings = await api.inbox.getInboxSettings({});
  if (settings.error)
    throw new Response("The settings could not be read.", { status: 500 });
  return { settings: settings.data };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(generalSettingsForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { teamDomainsText, defaultAssignee, ...rest } = input.data;
  const { api } = await authorize(args.request);
  const result = await api.inbox.upsertInboxSettings({
    ...rest,
    defaultAssignee: defaultAssignee ?? null,
    teamDomains: (teamDomainsText ?? "")
      .split(/[\s,;]+/)
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean)
  });
  return respond(args.request, result).redirect(path.to.inboxSettingsGeneral, {
    message: "Settings saved"
  });
}

export default function GeneralSettingsRoute() {
  const { settings } = useLoaderData<typeof loader>();
  return <GeneralSettingsForm settings={settings} />;
}
