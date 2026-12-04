// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { agentSettingsForm } from "~/modules/inbox/inbox.models";
import { isChatChannel } from "~/modules/inbox/inbox.utils";
import AgentSettings from "~/modules/inbox/ui/Settings/AgentSettings";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.settings": "View" });
  const [accounts, profiles, options, knowledge] = await Promise.all([
    api.inbox.listInboxAccounts({}),
    api.inbox.listInboxAgentProfiles({}),
    api.inbox.listInboxAgentOptions({}),
    api.inbox.listInboxKnowledge({})
  ]);
  if (accounts.error || profiles.error || options.error || knowledge.error)
    throw new Response("The agent settings could not be read.", {
      status: 500
    });
  return {
    accounts: accounts.data.filter((a) => isChatChannel(a.channel)),
    profiles: profiles.data,
    options: options.data,
    knowledge: knowledge.data
  };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(agentSettingsForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request);
  const to = path.to.inboxSettingsAgent;
  const data = input.data;
  if (data.intent === "profile") {
    const { intent: _, ...values } = data;
    return respond(
      args.request,
      await api.inbox.saveInboxAgentProfile({
        ...values,
        handoffAssignee: values.handoffAssignee ?? null
      })
    ).redirect(to, { message: "Agent saved" });
  }
  if (data.intent === "option") {
    const { intent: _, ...values } = data;
    return respond(
      args.request,
      await api.inbox.saveInboxAgentOption({
        ...values,
        url: values.url ?? null
      })
    ).redirect(to, { message: "Option saved" });
  }
  if (data.intent === "deleteOption") {
    return respond(
      args.request,
      await api.inbox.deleteInboxAgentOption({ id: data.id })
    ).redirect(to, { message: "Option deleted" });
  }
  if (data.intent === "knowledge") {
    const { intent: _, ...values } = data;
    return respond(
      args.request,
      await api.inbox.saveInboxKnowledge({
        ...values,
        source: values.source ?? null
      })
    ).redirect(to, { message: "Answer saved" });
  }
  return respond(
    args.request,
    await api.inbox.deleteInboxKnowledge({ id: data.id })
  ).redirect(to, { message: "Answer deleted" });
}

export default function AgentSettingsRoute() {
  return <AgentSettings {...useLoaderData<typeof loader>()} />;
}
