// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { msg } from "@lingui/core/macro";
import {
  type ActionFunctionArgs,
  data,
  type LoaderFunctionArgs
} from "react-router";
import { useLoaderData } from "react-router";
import {
  assignmentRulesValidator,
  inboxReportsGate
} from "~/modules/inbox/inbox.models";
import ReportsTabs from "~/modules/inbox/ui/Reports/ReportsTabs";
import AssignmentRules from "~/modules/inbox/ui/Settings/AssignmentRules";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export const handle: Handle = {
  breadcrumb: msg`Assignment rules`,
  to: path.to.inboxAssignmentRules
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, inboxReportsGate("View"));
  const rules = await api.inbox.listInboxAssignmentRules({});
  if (rules.error) {
    throw new Response("The assignment rules could not be read.", {
      status: 500
    });
  }
  return rules.data;
}

/** Saves the rows that changed, one request: `{ changes: [{ caseTypeId, assignee }] }`. */
export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request);
  const input = assignmentRulesValidator.safeParse(
    await request.json().catch(() => null)
  );
  if (!input.success) {
    return data({ success: false, message: "Invalid rules" }, { status: 400 });
  }
  const result = await api.inbox.saveInboxAssignmentRules(input.data);
  return result.error ? result : { success: true, saved: result.data.saved };
}

export default function AssignmentRoute() {
  const { rules, fallbackAssignee } = useLoaderData<typeof loader>();
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4">
      <ReportsTabs />
      <AssignmentRules rules={rules} fallbackAssignee={fallbackAssignee} />
    </div>
  );
}
