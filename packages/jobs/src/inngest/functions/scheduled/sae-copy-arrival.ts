// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/** Without a new batch from the SAE copy for this long, the company is told. */
export const COPY_STALE_MINUTES = 30;

/** True when the copy received nothing for COPY_STALE_MINUTES (or never). */
export function copyStopped(
  lastArrivalMs: number | null,
  nowMs: number
): boolean {
  if (lastArrivalMs === null || Number.isNaN(lastArrivalMs)) return true;
  return nowMs - lastArrivalMs > COPY_STALE_MINUTES * 60 * 1000;
}
