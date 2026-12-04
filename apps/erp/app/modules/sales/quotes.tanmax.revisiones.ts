// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: quote revisions (COT-D6, COT-D7). A sent quote is immutable;
// requoting makes revision n+1 of the same quoteId, and the older revision
// stops being current but is never deleted.

/** A quote can be revised once it is out with the customer. */
export const REVISABLE_STATUSES: readonly string[] = [
  "Sent",
  "Viewed",
  "Accepted"
];

const WITH_ORDER: readonly string[] = ["Ordered", "Partial"];

export type RevisionAction =
  | "status"
  | "finalize"
  | "convert"
  | "partida"
  | "revise"
  | "delete";

export const REPLACED_MESSAGE =
  "This revision was replaced by a newer one. Work on the current revision.";
export const HAS_ORDER_MESSAGE = "A quote that has an order cannot be revised.";
export const NOT_REVISABLE_MESSAGE = "Only a sent quote can be revised.";
export const DELETE_ONLY_DRAFT_MESSAGE = "Only a draft quote can be deleted.";

/** The highest revision of a quote; 0 when none is known. */
export function currentRevisionId(revisionIds: readonly number[]): number {
  return revisionIds.reduce((top, id) => (id > top ? id : top), 0);
}

/** Current (vigente) is derived: no other revision of the quote is higher. */
export function isCurrentRevision(
  revisionId: number,
  revisionIds: readonly number[]
): boolean {
  return !revisionIds.some((id) => id > revisionId);
}

/** Why the server refuses `action` on this quote, or null when it allows it. */
export function revisionRefusal(
  action: RevisionAction,
  quote: { status: string; revisionId: number; revisionIds: readonly number[] }
): string | null {
  if (action === "delete") {
    return quote.status === "Draft" ? null : DELETE_ONLY_DRAFT_MESSAGE;
  }
  if (!isCurrentRevision(quote.revisionId, quote.revisionIds)) {
    return REPLACED_MESSAGE;
  }
  if (action === "revise") {
    if (WITH_ORDER.includes(quote.status)) return HAS_ORDER_MESSAGE;
    if (!REVISABLE_STATUSES.includes(quote.status)) {
      return NOT_REVISABLE_MESSAGE;
    }
  }
  return null;
}
