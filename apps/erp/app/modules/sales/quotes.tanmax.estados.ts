// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: quote state machine, on top of Carbon's quoteStatus enum.

export const TANMAX_TRANSITIONS: Record<string, string[]> = {
  Measuring: ["Draft", "Technical Exception", "Discard Requested"],
  "Technical Exception": ["Draft", "Discard Requested"],
  Draft: ["Approved", "Technical Exception", "Discard Requested"],
  Approved: ["Sent", "Draft", "Discard Requested"],
  Sent: [
    "Viewed",
    "Accepted",
    "Ordered",
    "Partial",
    "Lost",
    "Discard Requested"
  ],
  Viewed: ["Accepted", "Ordered", "Partial", "Lost", "Discard Requested"],
  Accepted: ["Ordered", "Partial", "Discard Requested"],
  // A rejected request returns the quote to review.
  "Discard Requested": ["Cancelled", "Draft"],
  Ordered: [],
  Partial: [],
  Lost: [],
  Cancelled: [],
  Expired: []
};

export function canTransition(from: string, to: string): boolean {
  return (TANMAX_TRANSITIONS[from] ?? []).includes(to);
}

/** Review states are editable; a sent quote is immutable. */
export const EDITABLE_STATUSES: readonly string[] = [
  "Draft",
  "Technical Exception"
];
