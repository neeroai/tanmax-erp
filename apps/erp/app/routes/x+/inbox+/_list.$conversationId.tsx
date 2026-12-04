// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { holdsGate } from "@carbon/database/access";
import { redirect } from "@carbon/utils";
import type { LoaderFunctionArgs, MetaFunction } from "react-router";
import { openVisitStatuses } from "~/modules/inbox/inbox.utils";
import ConversationDetail from "~/modules/inbox/ui/Conversation/ConversationDetail";
import type { Handle } from "~/utils/handle";
import { recordMeta } from "~/utils/meta";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

// Needs `broadcast_table_changes` on inboxMessage, inboxNote, inboxEvent,
// inboxCase and inboxConversation (packages/database/src/event-system/attachments.ts).
export const handle: Handle = {
  realtime: [
    { table: "inboxConversation", column: "id", param: "conversationId" },
    {
      table: "inboxMessage",
      column: "conversationId",
      param: "conversationId"
    },
    { table: "inboxNote", column: "conversationId", param: "conversationId" },
    { table: "inboxEvent", column: "conversationId", param: "conversationId" },
    { table: "inboxCase", column: "conversationId", param: "conversationId" }
  ],
  breadcrumb: (_params: unknown, data: any) =>
    data?.conversation?.ticketNumber
      ? [{ breadcrumb: `#${data.conversation.ticketNumber}` }]
      : []
};

export const meta: MetaFunction<typeof loader> = ({ data }) =>
  recordMeta(
    data?.conversation?.ticketNumber
      ? `#${data.conversation.ticketNumber}`
      : null,
    "Ticket"
  );

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api, companyId, permissions, userId } = await authorize(request, {
    "inbox.conversations": "View"
  });
  const { conversationId } = params;
  if (!conversationId) throw new Error("Could not find conversationId");

  const [detail, settings, caseTypes, accounts, signature, rights, others] =
    await Promise.all([
      api.inbox.getConversation({ conversationId }),
      api.inbox.getInboxSettings({}),
      api.inbox.listInboxCaseTypes({}),
      api.inbox.listInboxAccounts({}),
      api.inbox.getInboxSignature({}),
      api.inbox.getInboxViewerRights({ conversationId }),
      api.inbox.listContactConversations({ conversationId }),
      api.inbox.markConversationsRead({ conversationIds: [conversationId] })
    ]);

  if (detail.error) {
    throw redirect(
      path.to.inbox,
      await flash(request, error(detail.error, "Failed to load the ticket"))
    );
  }
  if (settings.error) {
    throw redirect(
      path.to.inbox,
      await flash(request, error(settings.error, "Failed to load the settings"))
    );
  }

  if (rights.error) {
    throw redirect(
      path.to.inbox,
      await flash(request, error(rights.error, "Failed to load the ticket"))
    );
  }

  // Null: the caller does not see the visits, or no customer is linked.
  const { customerId } = detail.data.conversation;
  const visits =
    customerId &&
    holdsGate(permissions, { "service.visits": "View" }, companyId)
      ? await api.service.getServiceVisits({
          limit: 3,
          statuses: [...openVisitStatuses],
          sorts: [{ sortBy: "visitDate", sortAsc: true }],
          filters: [{ column: "customerId", operator: "eq", value: customerId }]
        })
      : null;

  return {
    ...detail.data,
    visits: visits && !visits.error ? visits.data.rows : null,
    visitsFailed: Boolean(visits?.error),
    settings: settings.data,
    caseTypes: caseTypes.data ?? [],
    accounts: accounts.data ?? [],
    signature: signature.data?.signature ?? "",
    otherConversations: others.data ?? [],
    canDraft: rights.data.canDraft,
    followUpSetByAuthorizer: rights.data.followUpSetByAuthorizer,
    viewer: {
      userId,
      direction: rights.data.direction,
      canWrite: rights.data.canWrite
    }
  };
}

export default function ConversationRoute() {
  return <ConversationDetail />;
}
