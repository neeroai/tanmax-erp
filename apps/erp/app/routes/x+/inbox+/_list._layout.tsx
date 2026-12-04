// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { RecordOutlet } from "@carbon/react";
import { redirect } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import { LuChevronLeft } from "react-icons/lu";
import type { LoaderFunctionArgs } from "react-router";
import { data, Link, useLoaderData, useParams } from "react-router";
import {
  GROUP_PAGE_SIZE,
  LIST_PAGE_SIZE,
  listSearch,
  parseListState
} from "~/modules/inbox/inbox.utils";
import ConversationList from "~/modules/inbox/ui/List/ConversationList";
import ViewsSidebar from "~/modules/inbox/ui/List/ViewsSidebar";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  realtime: ["inboxConversation", "inboxMessage", "inboxCase"]
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "View" });
  const state = parseListState(new URL(request.url).searchParams);

  // Six calls, in parallel: the rows, the counts of every view, the names the
  // rows and the views show, and the closing rule.
  const [list, counts, team, accounts, caseTypes, settings] = await Promise.all(
    [
      api.inbox.listConversations({
        view: state.view,
        tab: state.tab,
        channel: state.channel ?? undefined,
        order: state.order,
        search: state.q || undefined,
        group: state.group ?? undefined,
        limit: state.group ? LIST_PAGE_SIZE : GROUP_PAGE_SIZE,
        offset: state.group ? state.page * LIST_PAGE_SIZE : 0
      }),
      api.inbox.getInboxViewCounts({}),
      api.inbox.listInboxTeam({}),
      api.inbox.listInboxAccounts({}),
      api.inbox.listInboxCaseTypes({}),
      api.inbox.getInboxSettings({})
    ]
  );

  if (list.error) {
    // The Direction view is for authorizers: anyone else lands on their own.
    if (state.view === "direction" && list.error.category === "forbidden") {
      throw redirect(`${path.to.inbox}${listSearch(state, { view: "mine" })}`);
    }
    throw data(list.error.message, { status: 500 });
  }
  if (counts.error) throw data(counts.error.message, { status: 500 });
  if (team.error) throw data(team.error.message, { status: 500 });
  if (accounts.error) throw data(accounts.error.message, { status: 500 });
  if (caseTypes.error) throw data(caseTypes.error.message, { status: 500 });
  if (settings.error) throw data(settings.error.message, { status: 500 });

  return {
    state,
    rows: list.data.rows,
    groupTotals: list.data.groupTotals,
    tabTotals: list.data.tabTotals,
    counts: counts.data,
    onlyAuthorizerCloses: settings.data.onlyAuthorizerCloses,
    // The employee list is a view: its columns are nullable to the type system.
    team: team.data.flatMap((person) =>
      person.id && person.name
        ? [{ id: person.id, name: person.name, avatarUrl: person.avatarUrl }]
        : []
    ),
    accounts: accounts.data
      .filter((account) => account.showAsView)
      .map((account) => ({
        id: account.id,
        label: account.label,
        channel: account.channel,
        address: account.address
      })),
    caseTypes: caseTypes.data.map((type) => ({
      id: type.id,
      name: type.name
    }))
  };
}

export default function InboxListLayout() {
  const { t } = useLingui();
  const loaderData = useLoaderData<typeof loader>();
  const { conversationId } = useParams();
  const isOpen = Boolean(conversationId);

  return (
    <div className="flex h-full min-h-0 w-full">
      <ViewsSidebar
        state={loaderData.state}
        counts={loaderData.counts}
        team={loaderData.team}
        accounts={loaderData.accounts}
        className="hidden lg:flex"
      />
      {/* With no conversation open the list takes the whole width, as a table
          when it fits. An open one leaves it a column, and phones only the
          conversation. The rows follow the width of this container. */}
      <div
        className={`@container min-h-0 min-w-0 flex-col ${
          isOpen
            ? "hidden border-r md:flex md:w-[22rem] md:shrink-0 xl:w-[26rem]"
            : "flex flex-1"
        }`}
      >
        <ConversationList {...loaderData} />
      </div>
      <div
        className={`min-h-0 min-w-0 flex-1 flex-col ${
          isOpen ? "flex" : "hidden"
        }`}
      >
        {isOpen ? (
          <Link
            to={`${path.to.inbox}${listSearch(loaderData.state)}`}
            className="flex h-11 shrink-0 items-center gap-1 border-b px-3 text-sm text-muted-foreground md:hidden"
          >
            <LuChevronLeft className="size-4" />
            {t`Back to the list`}
          </Link>
        ) : null}
        <div className="flex min-h-0 flex-1 flex-col">
          <RecordOutlet />
        </div>
      </div>
    </div>
  );
}
