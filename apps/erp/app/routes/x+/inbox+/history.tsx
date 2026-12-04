// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { parseHistoryFilters } from "~/modules/inbox/inbox.utils";
import HistoryList from "~/modules/inbox/ui/Reports/HistoryList";
import ReportsTabs from "~/modules/inbox/ui/Reports/ReportsTabs";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export const handle: Handle = {
  breadcrumb: msg`History`,
  to: path.to.inboxHistory
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "View" });
  const filters = parseHistoryFilters(new URL(request.url).searchParams);
  const [history, caseTypes, team] = await Promise.all([
    api.inbox.listInboxHistory({
      q: filters.q || undefined,
      state: filters.state || undefined,
      caseTypeId: filters.caseTypeId || undefined,
      owner: filters.owner || undefined,
      from: filters.from || undefined,
      to: filters.to || undefined,
      page: filters.page
    }),
    api.inbox.listInboxCaseTypes({}),
    api.inbox.listInboxTeam({})
  ]);
  if (history.error || caseTypes.error || team.error) {
    throw new Response("The history could not be read.", { status: 500 });
  }
  return {
    filters,
    rows: history.data.rows,
    count: history.data.count,
    caseTypes: caseTypes.data.map((c) => ({ id: c.id, name: c.name })),
    team: team.data.flatMap((p) =>
      p.id ? [{ id: p.id, name: p.name ?? p.email ?? p.id }] : []
    )
  };
}

export default function InboxHistoryRoute() {
  const { filters, rows, count, caseTypes, team } =
    useLoaderData<typeof loader>();
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4">
      <ReportsTabs />
      <HistoryList
        rows={rows}
        count={count}
        filters={filters}
        caseTypes={caseTypes}
        team={team}
      />
    </div>
  );
}
