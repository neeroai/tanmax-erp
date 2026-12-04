// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/**
 * The sort order of every line after one moves to another place (COT-B19), or
 * null when nothing moves. Every line gets a number: old lines share one.
 */
export function reorder(
  ids: readonly string[],
  id: string,
  to: number
): Record<string, number> | null {
  const from = ids.indexOf(id);
  if (from === -1 || to < 0 || to >= ids.length || to === from) return null;
  const next = ids.filter((other) => other !== id);
  next.splice(to, 0, id);
  return Object.fromEntries(next.map((other, index) => [other, index + 1]));
}
