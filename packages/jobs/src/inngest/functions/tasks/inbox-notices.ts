// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Pure parts of the Inbox notices and schedules: what to say, who gets it, and
// the decisions that keep a notice from repeating. No I/O; the jobs in
// inbox-schedules.ts read the rows and send the result.

import type { Events } from "@carbon/lib/events";
import { NotificationEvent } from "@carbon/notifications";
import { formatDate } from "@carbon/utils";
import { fromAbsolute, getDayOfWeek } from "@internationalized/date";

export type NotifyData = Events["carbon/notify"]["data"];

/** The local hour the daily summary goes out, on the company's clock. */
export const SUMMARY_HOUR = 8;

// ─── Schedule time math ────────────────────────────────────────────────────────

export type LocalMoment = {
  /** `YYYY-MM-DD` on the company's calendar. */
  day: string;
  hour: number;
  /** 1 = Monday … 7 = Sunday. */
  isoWeekday: number;
};

/** `nowMs` is injected so the tests own the clock. */
export function localMoment(nowMs: number, timeZone: string): LocalMoment {
  const z = fromAbsolute(nowMs, timeZone);
  const sunday0 = getDayOfWeek(z, "en-US");
  return {
    day: `${String(z.year).padStart(4, "0")}-${String(z.month).padStart(2, "0")}-${String(z.day).padStart(2, "0")}`,
    hour: z.hour,
    isoWeekday: sunday0 === 0 ? 7 : sunday0
  };
}

/** Weekdays at 08:00 company time: the run of that hour sends, the others do not. */
export function isSummaryTime(moment: LocalMoment): boolean {
  return moment.hour === SUMMARY_HOUR && moment.isoWeekday <= 5;
}

// ─── Ticket notices ────────────────────────────────────────────────────────────

export function ticketLabel(
  ticketNumber: number | null,
  subject: string | null
): string {
  const number = ticketNumber === null ? "Ticket" : `Ticket #${ticketNumber}`;
  const text = (subject ?? "").replace(/\s+/g, " ").trim();
  return text ? `${number} · ${text.slice(0, 80)}` : number;
}

type TicketRef = {
  companyId: string;
  conversationId: string;
  ticketNumber: number | null;
  subject: string | null;
};

type Notice = (
  ref: TicketRef & { recipients: string[]; from?: string }
) => NotifyData | null;

function ticketNotice(
  event: NotificationEvent,
  title: (label: string) => string,
  body?: string
): Notice {
  return (ref) => {
    const userIds = [...new Set(ref.recipients)].filter(
      (id) => id && id !== ref.from
    );
    if (userIds.length === 0) return null;
    return {
      event,
      companyId: ref.companyId,
      documentId: ref.conversationId,
      recipient: { type: "users", userIds },
      from: ref.from,
      title: title(ticketLabel(ref.ticketNumber, ref.subject)),
      body
    };
  };
}

export const assignedNotice = ticketNotice(
  NotificationEvent.InboxAssigned,
  (label) => `${label} was assigned to you`
);

export const customerRepliedNotice = ticketNotice(
  NotificationEvent.InboxCustomerReplied,
  (label) => `${label}: the customer replied`
);

export function closeProposedNotice(
  ref: Parameters<Notice>[0] & { note?: string | null }
): NotifyData | null {
  return ticketNotice(
    NotificationEvent.InboxCloseProposed,
    (label) => `${label}: close proposed`,
    ref.note?.trim() || undefined
  )(ref);
}

export function overdueNotice(
  ref: Parameters<Notice>[0] & { dueDay: string }
): NotifyData | null {
  return ticketNotice(
    NotificationEvent.InboxOverdue,
    (label) => `${label} is overdue`,
    `The answer was due ${formatDate(ref.dueDay.slice(0, 10))}.`
  )(ref);
}

export function followUpNotice(
  ref: Parameters<Notice>[0] & { followUpDate: string }
): NotifyData | null {
  return ticketNotice(
    NotificationEvent.InboxFollowUp,
    (label) => `${label}: follow-up due`,
    `Follow-up date: ${formatDate(ref.followUpDate.slice(0, 10))}.`
  )(ref);
}

// ─── Dedupe decisions ──────────────────────────────────────────────────────────
// A conversation carries `overdueNoticeFor` (the responseDueAt a notice went out
// for) and `followUpNoticeFor` (the followUpDate). A notice goes out once per
// value: a new due time or a new follow-up day is a new notice.

// Instants are epoch milliseconds (the queries select them that way).

export function overdueNeedsNotice(row: {
  status: string;
  assignee: string | null;
  responseDueMs: number | null;
  overdueNoticeForMs: number | null;
  nowMs: number;
}): boolean {
  if (row.status !== "Open" || !row.assignee || row.responseDueMs === null) {
    return false;
  }
  if (row.responseDueMs > row.nowMs) return false;
  return row.overdueNoticeForMs !== row.responseDueMs;
}

export function followUpNeedsNotice(row: {
  status: string;
  recipient: string | null;
  /** `YYYY-MM-DD` */
  followUpDate: string | null;
  followUpNoticeFor: string | null;
  /** The company's today, `YYYY-MM-DD`. */
  today: string;
  /** Whether the company's business day has started on followUpDate (or passed). */
  morningPassed: boolean;
}): boolean {
  if (row.status !== "Open" || !row.recipient || !row.followUpDate)
    return false;
  if (row.followUpDate > row.today || !row.morningPassed) return false;
  return row.followUpNoticeFor !== row.followUpDate;
}

// ─── Daily summary ─────────────────────────────────────────────────────────────

export type SummaryRow = {
  companyId: string;
  userId: string;
  overdue: number;
  /** Customer wrote last: the team owes an answer. */
  team: number;
  /** The team answered: waiting on the customer. */
  customer: number;
  /** A close proposed, waiting on an authorizer. */
  proposed: number;
};

export type SummaryInput = {
  rows: SummaryRow[];
  /** People holding inbox.direction at Edit. */
  authorizers: { companyId: string; userId: string }[];
  /** Proposed-to-close tickets of the whole company. */
  proposedByCompany: Map<string, number>;
  /** The company's day, `YYYY-MM-DD`: part of the idempotency key. */
  dayByCompany: Map<string, string>;
};

export type SummaryNotice = {
  /** Same key, same day: Inngest drops the repeat. */
  idempotencyKey: string;
  data: NotifyData;
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function summaryBody(c: {
  overdue: number;
  team: number;
  customer: number;
  proposed: number;
  toAuthorize: number;
}): string {
  const parts = [
    `Overdue: ${c.overdue}`,
    `With the team: ${c.team}`,
    `Waiting on the customer: ${c.customer}`,
    `Proposed to close: ${c.proposed}`
  ];
  if (c.toAuthorize > 0) parts.push(`To authorize: ${c.toAuthorize}`);
  return parts.join(" · ");
}

/**
 * One summary per person with open tickets; an authorizer also gets the
 * company's proposed-to-close count, and one with nothing of their own but
 * proposals to authorize still gets it. Nothing to say, nothing sent.
 */
export function buildDailySummaries(input: SummaryInput): SummaryNotice[] {
  const people = new Map<
    string,
    {
      companyId: string;
      userId: string;
      own: SummaryRow | null;
      toAuthorize: number;
    }
  >();
  const keyOf = (companyId: string, userId: string) => `${companyId}|${userId}`;

  for (const r of input.rows) {
    people.set(keyOf(r.companyId, r.userId), {
      companyId: r.companyId,
      userId: r.userId,
      own: r,
      toAuthorize: 0
    });
  }
  for (const a of input.authorizers) {
    const toAuthorize = input.proposedByCompany.get(a.companyId) ?? 0;
    if (toAuthorize === 0) continue;
    const k = keyOf(a.companyId, a.userId);
    const existing = people.get(k);
    if (existing) existing.toAuthorize = toAuthorize;
    else
      people.set(k, {
        companyId: a.companyId,
        userId: a.userId,
        own: null,
        toAuthorize
      });
  }

  const notices: SummaryNotice[] = [];
  for (const p of [...people.values()].sort((a, b) =>
    keyOf(a.companyId, a.userId).localeCompare(keyOf(b.companyId, b.userId))
  )) {
    const c = {
      overdue: p.own?.overdue ?? 0,
      team: p.own?.team ?? 0,
      customer: p.own?.customer ?? 0,
      proposed: p.own?.proposed ?? 0,
      toAuthorize: p.toAuthorize
    };
    const open = c.team + c.customer + c.proposed;
    if (open === 0 && c.overdue === 0 && c.toAuthorize === 0) continue;
    const day = input.dayByCompany.get(p.companyId) ?? "";
    notices.push({
      idempotencyKey: `inbox-summary:${p.companyId}:${p.userId}:${day}`,
      data: {
        event: NotificationEvent.InboxDailySummary,
        companyId: p.companyId,
        documentId: `summary:${day}`,
        recipient: { type: "user", userId: p.userId },
        title:
          open > 0
            ? `Inbox summary: ${plural(open, "open ticket", "open tickets")}`
            : "Inbox summary: closes to authorize",
        body: summaryBody(c)
      }
    });
  }
  return notices;
}
