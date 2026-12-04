// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the subject and message the executive writes when approving
// (COT-D14).

export const MAX_SUBJECT = 200;
export const MAX_MESSAGE = 5000;

/** The subject on one line, or the fallback when it is empty. */
export function cleanSubject(
  subject: string | null | undefined,
  fallback: string
): string {
  return subject?.replace(/\s+/g, " ").trim() || fallback;
}

/** The message trimmed, its line breaks kept; null when it is empty. */
export function cleanMessage(
  message: string | null | undefined
): string | null {
  return message?.trim() || null;
}
