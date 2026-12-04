// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { caseTypeIntentForm } from "~/modules/inbox/inbox.models";
import CaseTypesSettings from "~/modules/inbox/ui/Settings/CaseTypesSettings";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.settings": "View" });
  const caseTypes = await api.inbox.listInboxCaseTypes({});
  if (caseTypes.error)
    throw new Response("The case types could not be read.", { status: 500 });
  return { caseTypes: caseTypes.data };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(caseTypeIntentForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { intent, id, name, defaultAssignee, active } = input.data;
  const { api } = await authorize(args.request);
  const result =
    intent === "delete"
      ? await api.inbox.deleteInboxCaseType({ id: id ?? "" })
      : await api.inbox.upsertInboxCaseType({
          id,
          name: name ?? "",
          defaultAssignee: defaultAssignee ?? null,
          active
        });
  return respond(args.request, result).redirect(
    path.to.inboxSettingsCaseTypes,
    {
      message: intent === "delete" ? "Case type deleted" : "Case type saved"
    }
  );
}

export default function CaseTypesRoute() {
  const { caseTypes } = useLoaderData<typeof loader>();
  return <CaseTypesSettings caseTypes={caseTypes} />;
}
