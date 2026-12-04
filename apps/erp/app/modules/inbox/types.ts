// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";

export type InboxCase = Database["public"]["Tables"]["inboxCase"]["Row"];
export type InboxEvent = Database["public"]["Tables"]["inboxEvent"]["Row"];
export type InboxNote = Database["public"]["Tables"]["inboxNote"]["Row"];
export type InboxMessage = Database["public"]["Tables"]["inboxMessage"]["Row"];
export type InboxAccount = Database["public"]["Tables"]["inboxAccount"]["Row"];
export type InboxCaseType =
  Database["public"]["Tables"]["inboxCaseType"]["Row"];
export type InboxAgentProfile =
  Database["public"]["Tables"]["inboxAgentProfile"]["Row"];
export type InboxAgentOption =
  Database["public"]["Tables"]["inboxAgentOption"]["Row"];
export type InboxKnowledge =
  Database["public"]["Tables"]["inboxKnowledge"]["Row"];
