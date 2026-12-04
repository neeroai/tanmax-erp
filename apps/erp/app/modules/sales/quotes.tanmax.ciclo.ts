// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the one lifecycle label of list, board and record (COT-E7,
// COT-E12). «Overdue» (Vencida) is computed, never stored.

export const OVERDUE = "Overdue" as const;

/** A quote out with the customer: its vigencia runs. */
export const OVERDUE_FROM: readonly string[] = ["Sent", "Viewed"];

/**
 * The status to show: Overdue for a Sent or Viewed quote whose vigencia is
 * before `today` (a YYYY-MM-DD in the company timezone), else the stored one.
 * Both are compared as calendar dates, as text.
 */
export function lifecycleStatus(
  status: string,
  expirationDate: string | null | undefined,
  today: string | null | undefined
): string {
  if (!OVERDUE_FROM.includes(status) || !expirationDate || !today) {
    return status;
  }
  return expirationDate.slice(0, 10) < today ? OVERDUE : status;
}
