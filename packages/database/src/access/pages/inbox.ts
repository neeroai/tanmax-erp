// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Page } from "../registry";

export const LABEL = "Inbox";

/**
 * The company's conversations by email, WhatsApp and internal tickets.
 * Conversations: read, answer and move tickets. Dirección: the authorizer's
 * view, and at Edit the right to close when the company keeps closing to
 * authorizers. Settings: accounts, case types, hours and holidays.
 */
export const PAGES = [
  {
    id: "inbox.conversations",
    label: "Conversations",
    maxLevel: "Full",
    tables: [
      "inboxConversation",
      "inboxMessage",
      "inboxAttachment",
      "inboxRead",
      "inboxCase",
      "inboxNote",
      "inboxEvent",
      "inboxSignature",
      "inboxContact",
      "inboxAgentTurn"
    ],
    // A conversation shows the customer it is linked to and lets a person link one.
    readers: ["customer", "contact", "customerContact"],
    paths: ["/x/inbox"]
  },
  {
    id: "inbox.direction",
    label: "Direction",
    maxLevel: "Edit",
    tables: [],
    paths: ["/x/inbox/direction"]
  },
  {
    id: "inbox.settings",
    label: "Settings",
    maxLevel: "Full",
    tables: [
      "inboxSettings",
      "inboxHoliday",
      "inboxAccount",
      "inboxCaseType",
      "inboxAgentOption",
      "inboxAgentProfile",
      "inboxKnowledge"
    ],
    paths: ["/x/inbox/settings"]
  }
] as const satisfies readonly Page[];
