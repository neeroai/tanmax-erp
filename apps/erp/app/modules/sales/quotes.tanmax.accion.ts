// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { OVERDUE } from "./quotes.tanmax.ciclo";

export type PrimaryAction = "approve" | "convert" | "revise" | "order";

const BY_STATE: Record<string, PrimaryAction> = {
  Draft: "approve",
  Sent: "convert",
  Viewed: "convert",
  Accepted: "convert",
  [OVERDUE]: "revise",
  Ordered: "order",
  Partial: "order"
};

/**
 * The one primary action of the record bar (COT-A20), by the state the quote
 * shows. None while it is measured, discarded or replaced.
 */
export function primaryAction(
  state: string,
  isCurrent: boolean
): PrimaryAction | null {
  return isCurrent ? (BY_STATE[state] ?? null) : null;
}
