// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Inbox schedules and notices:
//   inbox-review-sweep   every 10 min: cases waiting on the customer whose review time passed return to the team
//   inbox-notice-sweep   every 5 min: overdue and follow-up notices, once per due time / follow-up day
//   inbox-daily-summary  hourly: at 08:00 company time on weekdays, one summary per person with open tickets
//   inbox-notify         event: assigned, close proposed and customer replied, sent by the app and the ingest jobs
// Every query reads all companies at once; none runs per row.

import type { KyselyDatabase } from "@carbon/database/client";
import type { Events } from "@carbon/lib/events";
import { getLogger } from "@carbon/logger";
import { type Kysely, sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import {
  assignedNotice,
  buildDailySummaries,
  closeProposedNotice,
  customerRepliedNotice,
  followUpNeedsNotice,
  followUpNotice,
  isSummaryTime,
  localMoment,
  type NotifyData,
  overdueNeedsNotice,
  overdueNotice,
  type SummaryRow
} from "./inbox-notices";

const log = getLogger("jobs", "inbox-schedules");

type Db = Kysely<KyselyDatabase>;

/** One send carries at most 512 KB; a notice is a few hundred bytes. */
const SEND_CHUNK = 500;
/** Conversations one notice sweep handles; the next run takes the rest. */
const SWEEP_LIMIT = 500;

type NotifyEvent = { name: "carbon/notify"; data: NotifyData; id?: string };

const toEvent = (data: NotifyData, id?: string): NotifyEvent => ({
  name: "carbon/notify",
  data,
  ...(id ? { id } : {})
});

async function sendChunks(
  step: {
    sendEvent: (id: string, events: NotifyEvent[]) => Promise<unknown>;
  },
  prefix: string,
  events: NotifyEvent[]
) {
  for (let i = 0; i * SEND_CHUNK < events.length; i++) {
    await step.sendEvent(
      `${prefix}-${i}`,
      events.slice(i * SEND_CHUNK, (i + 1) * SEND_CHUNK)
    );
  }
}

// ─── Review sweep ──────────────────────────────────────────────────────────────

export async function returnCasesDue(db: Db): Promise<number> {
  const { rows } = await sql<{ n: number }>`
    select inbox_cases_review_due() as "n"
  `.execute(db);
  return rows[0]?.n ?? 0;
}

export const inboxReviewSweepFunction = inngest.createFunction(
  { id: "inbox-review-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "*/10 * * * *" },
  async ({ step }) => {
    const returned = await step.run("review-due", () =>
      returnCasesDue(getJobDatabaseClient())
    );
    return { returned };
  }
);

// ─── Overdue and follow-up notices ─────────────────────────────────────────────

type OverdueRow = {
  conversationId: string;
  companyId: string;
  ticketNumber: number | null;
  subject: string | null;
  status: string;
  assignee: string | null;
  responseDueMs: number | null;
  overdueNoticeForMs: number | null;
  dueDay: string;
  nowMs: number;
};

/**
 * Finds the conversations past their response time that were not told about
 * yet, then claims them in one UPDATE: the claim re-checks the same condition,
 * so two sweeps never both send for one due time.
 */
export async function claimOverdueNotices(db: Db): Promise<NotifyData[]> {
  const { rows } = await sql<OverdueRow>`
    select c."id" as "conversationId", c."companyId", c."ticketNumber", c."subject", c."status",
      c."assignee",
      (extract(epoch from c."responseDueAt") * 1000)::float8 as "responseDueMs",
      (extract(epoch from c."overdueNoticeFor") * 1000)::float8 as "overdueNoticeForMs",
      (c."responseDueAt" at time zone coalesce(nullif(co."timezone", ''), 'America/Mexico_City'))::date::text as "dueDay",
      (extract(epoch from now()) * 1000)::float8 as "nowMs"
    from "inboxConversation" c
    join "company" co on co."id" = c."companyId"
    where c."status" = 'Open' and c."assignee" is not null
      and not c."isSpam" and not c."isNoise"
      and c."responseDueAt" <= now()
      and c."overdueNoticeFor" is distinct from c."responseDueAt"
    order by c."responseDueAt"
    limit ${SWEEP_LIMIT}
  `.execute(db);
  const due = rows.filter((r) => overdueNeedsNotice(r));
  if (due.length === 0) return [];

  const claimed = await sql<{ id: string }>`
    update "inboxConversation" c set "overdueNoticeFor" = c."responseDueAt"
    where c."id" in (${sql.join(due.map((r) => r.conversationId))})
      and c."status" = 'Open' and c."responseDueAt" <= now()
      and c."overdueNoticeFor" is distinct from c."responseDueAt"
    returning c."id"
  `.execute(db);
  const won = new Set(claimed.rows.map((r) => r.id));
  return due
    .filter((r) => won.has(r.conversationId))
    .map((r) =>
      overdueNotice({
        companyId: r.companyId,
        conversationId: r.conversationId,
        ticketNumber: r.ticketNumber,
        subject: r.subject,
        recipients: [r.assignee as string],
        dueDay: r.dueDay
      })
    )
    .filter((n): n is NotifyData => n !== null);
}

type FollowUpRow = {
  conversationId: string;
  companyId: string;
  ticketNumber: number | null;
  subject: string | null;
  status: string;
  recipient: string | null;
  followUpDate: string;
  followUpNoticeFor: string | null;
  today: string;
  morningPassed: boolean;
};

/** The follow-up day has come and the company's business day has started. */
export async function claimFollowUpNotices(db: Db): Promise<NotifyData[]> {
  const { rows } = await sql<FollowUpRow>`
    select c."id" as "conversationId", c."companyId", c."ticketNumber", c."subject", c."status",
      coalesce(c."assignee", c."followUpSetBy") as "recipient",
      c."followUpDate"::text as "followUpDate",
      c."followUpNoticeFor"::text as "followUpNoticeFor",
      company_today(c."companyId")::text as "today",
      (now() >= inbox_business_morning(c."companyId", c."followUpDate")) as "morningPassed"
    from "inboxConversation" c
    where c."status" = 'Open' and c."followUpDate" is not null
      and not c."isSpam" and not c."isNoise"
      and c."followUpDate" <= company_today(c."companyId")
      and c."followUpNoticeFor" is distinct from c."followUpDate"
    order by c."followUpDate"
    limit ${SWEEP_LIMIT}
  `.execute(db);
  const due = rows.filter((r) => followUpNeedsNotice(r));
  if (due.length === 0) return [];

  const claimed = await sql<{ id: string }>`
    update "inboxConversation" c set "followUpNoticeFor" = c."followUpDate"
    where c."id" in (${sql.join(due.map((r) => r.conversationId))})
      and c."status" = 'Open' and c."followUpDate" is not null
      and c."followUpNoticeFor" is distinct from c."followUpDate"
    returning c."id"
  `.execute(db);
  const won = new Set(claimed.rows.map((r) => r.id));
  return due
    .filter((r) => won.has(r.conversationId))
    .map((r) =>
      followUpNotice({
        companyId: r.companyId,
        conversationId: r.conversationId,
        ticketNumber: r.ticketNumber,
        subject: r.subject,
        recipients: [r.recipient as string],
        followUpDate: r.followUpDate
      })
    )
    .filter((n): n is NotifyData => n !== null);
}

export const inboxNoticeSweepFunction = inngest.createFunction(
  { id: "inbox-notice-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "*/5 * * * *" },
  async ({ step }) => {
    // The claim is memoized: a retry of the send never claims twice, and a
    // failed claim marked nothing.
    const notices = await step.run("claim", async () => {
      const db = getJobDatabaseClient();
      const overdue = await claimOverdueNotices(db);
      const followUp = await claimFollowUpNotices(db);
      return [...overdue, ...followUp];
    });
    await sendChunks(
      step,
      "notify-ticket",
      notices.map((n) => toEvent(n))
    );
    return { notices: notices.length };
  }
);

// ─── Daily summary ─────────────────────────────────────────────────────────────

type CompanyClock = { companyId: string; timezone: string; nowMs: number };

/** People of the given companies holding inbox.direction at Edit or more. */
export async function findAuthorizers(
  db: Db,
  companyIds: string[]
): Promise<{ companyId: string; userId: string }[]> {
  if (companyIds.length === 0) return [];
  const { rows } = await sql<{ companyId: string; userId: string }>`
    select e."companyId", e."id" as "userId"
    from "employee" e
    where e."companyId" in (${sql.join(companyIds)})
      and util.access_level(e."id", null, e."companyId", 'inbox.direction') >= 'Edit'::"permissionLevel"
  `.execute(db);
  return rows;
}

export async function buildSummaries(db: Db) {
  const clocks = (
    await sql<CompanyClock>`
      select c."companyId", coalesce(nullif(co."timezone", ''), 'America/Mexico_City') as "timezone",
        (extract(epoch from now()) * 1000)::float8 as "nowMs"
      from (select distinct "companyId" from "inboxConversation" where "status" = 'Open') c
      join "company" co on co."id" = c."companyId"
    `.execute(db)
  ).rows;

  const dayByCompany = new Map<string, string>();
  const due: string[] = [];
  for (const c of clocks) {
    const moment = localMoment(c.nowMs, c.timezone);
    if (!isSummaryTime(moment)) continue;
    due.push(c.companyId);
    dayByCompany.set(c.companyId, moment.day);
  }
  if (due.length === 0) return [];

  const [rows, proposed, authorizers] = await Promise.all([
    sql<SummaryRow>`
      select c."companyId", c."assignee" as "userId",
        (count(*) filter (where c."responseDueAt" < now()))::int as "overdue",
        (count(*) filter (where c."closeProposedAt" is null and c."waitingSince" is not null))::int as "team",
        (count(*) filter (where c."closeProposedAt" is null and c."waitingSince" is null))::int as "customer",
        (count(*) filter (where c."closeProposedAt" is not null))::int as "proposed"
      from "inboxConversation" c
      where c."status" = 'Open' and c."assignee" is not null
        and not c."isSpam" and not c."isNoise"
        and c."companyId" in (${sql.join(due)})
      group by c."companyId", c."assignee"
    `.execute(db),
    sql<{ companyId: string; n: number }>`
      select c."companyId", count(*)::int as "n"
      from "inboxConversation" c
      where c."status" = 'Open' and c."closeProposedAt" is not null
        and not c."isSpam" and not c."isNoise"
        and c."companyId" in (${sql.join(due)})
      group by c."companyId"
    `.execute(db),
    findAuthorizers(db, due)
  ]);

  return buildDailySummaries({
    rows: rows.rows,
    authorizers,
    proposedByCompany: new Map(proposed.rows.map((r) => [r.companyId, r.n])),
    dayByCompany
  });
}

export const inboxDailySummaryFunction = inngest.createFunction(
  { id: "inbox-daily-summary", retries: 1, concurrency: { limit: 1 } },
  // Hourly: companies sit in different time zones, so each run asks whose
  // clock reads 08:00 on a weekday. The event id keeps a repeat from sending twice.
  { cron: "0 * * * *" },
  async ({ step }) => {
    const summaries = await step.run("summaries", () =>
      buildSummaries(getJobDatabaseClient())
    );
    await sendChunks(
      step,
      "notify-summary",
      summaries.map((s) => toEvent(s.data, s.idempotencyKey))
    );
    return { summaries: summaries.length };
  }
);

// ─── Event notices ─────────────────────────────────────────────────────────────

type NotifyKind = Events["carbon/inbox-notify"]["data"]["kind"];

type TicketRow = {
  ticketNumber: number | null;
  subject: string | null;
  assignee: string | null;
  closeProposedNote: string | null;
};

export async function buildEventNotice(
  db: Db,
  p: Events["carbon/inbox-notify"]["data"]
): Promise<NotifyData[]> {
  const { companyId, conversationId, kind, actorId } = p;
  const ticket = (
    await sql<TicketRow>`
      select c."ticketNumber", c."subject", c."assignee", c."closeProposedNote"
      from "inboxConversation" c
      where c."id" = ${conversationId} and c."companyId" = ${companyId}
    `.execute(db)
  ).rows[0];
  if (!ticket) return [];
  const ref = {
    companyId,
    conversationId,
    ticketNumber: ticket.ticketNumber,
    subject: ticket.subject,
    from: actorId
  };

  const one = (n: NotifyData | null) => (n ? [n] : []);
  switch (kind satisfies NotifyKind) {
    case "assigned":
      return one(
        assignedNotice({
          ...ref,
          recipients: ticket.assignee ? [ticket.assignee] : []
        })
      );
    case "customerReplied": {
      if (!p.messageId) return [];
      const inbound = await sql<{ id: string }>`
        select m."id" from "inboxMessage" m
        where m."id" = ${p.messageId} and m."companyId" = ${companyId}
          and m."direction" = 'Inbound' and not m."isNoise"
      `.execute(db);
      if (inbound.rows.length === 0) return [];
      return one(
        customerRepliedNotice({
          ...ref,
          from: undefined,
          recipients: ticket.assignee ? [ticket.assignee] : []
        })
      );
    }
    case "closeProposed": {
      const authorizers = await findAuthorizers(db, [companyId]);
      return one(
        closeProposedNotice({
          ...ref,
          note: ticket.closeProposedNote,
          recipients: authorizers.map((a) => a.userId)
        })
      );
    }
  }
}

export const inboxNotifyFunction = inngest.createFunction(
  { id: "inbox-notify", retries: 3 },
  { event: "carbon/inbox-notify" },
  async ({ event, step }) => {
    const notices = await step.run("build", () =>
      buildEventNotice(getJobDatabaseClient(), event.data)
    );
    if (notices.length === 0) {
      log.info("Inbox notice has no one to tell", {
        kind: event.data.kind,
        conversationId: event.data.conversationId
      });
      return { notices: 0 };
    }
    await step.sendEvent(
      "notify",
      notices.map((n) => toEvent(n))
    );
    return { notices: notices.length };
  }
);
