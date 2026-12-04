// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: a quote with a living order is not discarded (COT-E4).

export const HAS_LIVING_ORDER_MESSAGE =
  "A quote with a living order cannot be discarded. Cancel the order first.";

/** Why a discard is refused for the orders linked to the quote, or null. */
export function livingOrderRefusal(
  status: string,
  orderStatuses: readonly string[]
): string | null {
  if (status !== "Discard Requested" && status !== "Cancelled") return null;
  return orderStatuses.some((s) => s !== "Cancelled")
    ? HAS_LIVING_ORDER_MESSAGE
    : null;
}
