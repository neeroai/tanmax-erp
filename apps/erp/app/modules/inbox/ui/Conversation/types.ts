// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import type { ServiceVisit } from "~/modules/service/types";
import type { InboxActor } from "../../inbox.utils";
import type {
  InboxAccount,
  InboxCase,
  InboxCaseType,
  InboxEvent,
  InboxMessage,
  InboxNote
} from "../../types";

export type InboxAttachmentRow =
  Database["public"]["Tables"]["inboxAttachment"]["Row"];
export type InboxConversationRow =
  Database["public"]["Tables"]["inboxConversation"]["Row"];

export type InboxSettingsData = {
  onlyAuthorizerCloses: boolean;
  responseHours: number;
  reviewDays: number;
  businessHoursStart: string;
  businessHoursEnd: string;
  businessDays: number[];
  defaultAssignee: string | null;
  teamDomains: string[];
};

/** What the conversation route's loader returns. */
export type ConversationData = {
  conversation: InboxConversationRow;
  messages: InboxMessage[];
  notes: InboxNote[];
  events: InboxEvent[];
  cases: InboxCase[];
  attachments: InboxAttachmentRow[];
  settings: InboxSettingsData;
  caseTypes: InboxCaseType[];
  accounts: InboxAccount[];
  signature: string;
  followUpSetByAuthorizer: boolean;
  /** Newest other conversations of the same contact. */
  otherConversations: {
    id: string;
    ticketNumber: number | null;
    subject: string | null;
    channel: string;
    status: string;
  }[];
  /** The customer's open visits, soonest first; null when the caller does not see them. */
  visits: ServiceVisit[] | null;
  visitsFailed: boolean;
  canDraft: boolean;
  viewer: InboxActor & { canWrite: boolean };
};

export type ComposerTab = "reply" | "replyAll" | "note";

/** A case still being worked: not closed and not discarded. */
export const isActiveCase = (c: Pick<InboxCase, "status">) =>
  c.status !== "Closed" && c.status !== "Discarded";
