// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the sales follow-up of a quote the customer has (COT-E8, PED-I4,
// PED-I5) and the approver's decision on a discard (COT-E3). The rules live in
// the database (quote_follow_up_guard, quote_discard_*); here are their words,
// the input shape and the closing-date marks. Expected values: tanmax-admin
// lib/contextos/cotizaciones/seguimiento/{registros,agrupar}.ts.

import { parseDate } from "@internationalized/date";
import { msg } from "@lingui/core/macro";
import { z } from "zod";

/** A quote the customer has takes a follow-up. */
export const FOLLOW_UP_STATUSES: readonly string[] = [
  "Sent",
  "Viewed",
  "Accepted"
];

const blankToNull = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? null : value;

/** At least one of the three; blank means nothing was said. */
export const followUpValidator = z
  .object({
    received: z.preprocess(
      (value) =>
        value === "yes" || value === true
          ? true
          : value === "no" || value === false
            ? false
            : null,
      z.boolean().nullable()
    ),
    doubts: z.preprocess(
      blankToNull,
      z.string().trim().max(2000).nullable().default(null)
    ),
    expectedCloseDate: z.preprocess(
      blankToNull,
      z.iso.date().nullable().default(null)
    )
  })
  .refine(
    (row) =>
      row.received !== null ||
      row.doubts !== null ||
      row.expectedCloseDate !== null,
    { message: "FOLLOW_UP_EMPTY: say at least one thing" }
  );

export type FollowUp = z.infer<typeof followUpValidator>;

export const quoteRefusal = {
  FOLLOW_UP_EMPTY: msg({
    message: "Say at least one thing: received, doubts or close date",
    context: "quote"
  }),
  FOLLOW_UP_NOT_SENT: msg({
    message: "The follow-up is for a quote the customer has",
    context: "quote"
  }),
  FOLLOW_UP_NO_QUOTE: msg({ message: "Quote not found", context: "quote" }),
  FOLLOW_UP_IMMUTABLE: msg({
    message: "A follow-up is added, never changed",
    context: "quote"
  }),
  QUOTE_DISCARD_NOT_APPROVED: msg({
    message: "Discarding needs an approved request",
    context: "quote"
  }),
  QUOTE_DISCARD_PENDING: msg({
    message: "The discard request is decided first",
    context: "quote"
  }),
  QUOTE_DISCARD_NO_REQUEST: msg({
    message: "There is no discard request to decide",
    context: "quote"
  }),
  QUOTE_DISCARD_NEEDS_REASON: msg({
    message: "Rejecting needs a reason",
    context: "quote"
  }),
  QUOTE_HAS_ORDER: msg({
    message: "A quote with a living order is not discarded",
    context: "quote"
  }),
  EXCHANGE_RATE_STALE: msg({
    message: "The exchange rate is out of date. Update it and try again",
    context: "quote"
  })
};

export type QuoteRefusalCode = keyof typeof quoteRefusal;

/** The refusal code a message carries («CODE: text»), or null. */
export function quoteRefusalCode(
  message: string | null | undefined
): QuoteRefusalCode | null {
  const code = /\b([A-Z]+(?:_[A-Z]+)+):/.exec(message ?? "")?.[1];
  return code && code in quoteRefusal ? (code as QuoteRefusalCode) : null;
}

/** Inclusive: today + 3. */
export const DAYS_SOON = 3;

export type CloseMark = "soon" | "past" | null;

/** null also for «no date»: a missing date is a group, not a mark. */
export function closeMark(
  date: string | null | undefined,
  today: string | null | undefined
): CloseMark {
  if (!date || !today) return null;
  if (date < today) return "past";
  return date <= parseDate(today).add({ days: DAYS_SOON }).toString()
    ? "soon"
    : null;
}

/** Closest close date first; those without one keep their order at the end. */
export function sortByClose<T>(
  rows: readonly T[],
  closeOf: (row: T) => string | null | undefined
): T[] {
  const dated = rows.filter((row) => closeOf(row));
  return [
    ...dated.toSorted((a, b) =>
      String(closeOf(a)).localeCompare(String(closeOf(b)))
    ),
    ...rows.filter((row) => !closeOf(row))
  ];
}

export type FollowUpRow = {
  folio: string;
  quoteId: string;
  received: boolean | null;
  doubts: string | null;
  expectedCloseDate: string | null;
};

/**
 * What the list shows of a quote, from its rows newest first: the close date and
 * doubts are the folio's last ones; received is the revision's own, because a
 * new revision is a new sending.
 */
export function followUpSummary(rows: readonly FollowUpRow[], quoteId: string) {
  return {
    received:
      rows.find((row) => row.quoteId === quoteId && row.received !== null)
        ?.received ?? null,
    doubts: rows.find((row) => row.doubts !== null)?.doubts ?? null,
    expectedCloseDate:
      rows.find((row) => row.expectedCloseDate !== null)?.expectedCloseDate ??
      null
  };
}
