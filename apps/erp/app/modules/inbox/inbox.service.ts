// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createOpenAI } from "@ai-sdk/openai";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import {
  serverFnRefusal,
  unwrap as unwrapEnvelope
} from "@carbon/api/service-tools.server";
import { getUserClaims } from "@carbon/auth/users.server";
import type { Database } from "@carbon/database";
import { getCompanyTimeZone } from "@carbon/database";
import { holdsGate } from "@carbon/database/access";
import {
  type Kysely,
  type KyselyDatabase,
  withTransaction
} from "@carbon/database/client";
import { toJson } from "@carbon/database/json";
import { getEnv } from "@carbon/env";
import {
  isUnsafeStoragePath,
  storage as companyStorage,
  TEMP_STAGING_BUCKET
} from "@carbon/files";
import { TiptapText } from "@carbon/files/markdown";
import { batchTrigger } from "@carbon/jobs";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { generateText } from "ai";
import {
  type Expression,
  type ExpressionBuilder,
  type RawBuilder,
  type SqlBool,
  sql,
  type Updateable
} from "kysely";
import type { z } from "zod";
import type { sendReplyValidator } from "./inbox.models";
import {
  type AccuracyCase,
  type BusinessRules,
  attachmentsFit,
  CHAT_CHANNELS,
  calculateAccuracy,
  calculateResponseTimes,
  countSurvey,
  canClose,
  canSetFollowUp,
  checkReply,
  DRAFT_REPLY_INSTRUCTIONS,
  draftReplyPrompt,
  GROUP_PAGE_SIZE,
  type HistoryFilters,
  type HistoryState,
  historyStateOf,
  type InboxActor,
  type InboxCloseSettings,
  type InboxGroup,
  type InboxOrder,
  type InboxTab,
  type InboxView,
  isStagedInboxPath,
  type InboxChannel,
  isChatChannel,
  replyWindow,
  LIST_PAGE_SIZE,
  MAX_REPLY_ATTACHMENT_BYTES,
  type StagedFile,
  ACCENTED,
  foldAccents,
  UNACCENTED,
  likePattern,
  parseEmailDoc,
  parseSearch,
  parseView,
  renderEmailHtml,
  replySubjectFor,
  storageFileName,
  type TimingConversation,
  type TimingMessage,
  UNDO_WINDOW_SECONDS
} from "./inbox.utils";

type Db = Kysely<KyselyDatabase>;
type Client = SupabaseClient<Database>;
type EventType = Database["public"]["Enums"]["inboxEventType"];
type ConversationUpdate = Updateable<KyselyDatabase["inboxConversation"]>;
type ConversationEb = ExpressionBuilder<KyselyDatabase, "inboxConversation">;

/** A refusal: `status` is the HTTP-like status the service function maps to a category. */
export type Refusal = { status: number; message: string; field?: string };
export type Out<T> = { data: T; error: null } | { data: null; error: Refusal };

const ok = <T>(data: T): Out<T> => ({ data, error: null });
const refuse = (
  status: number,
  message: string,
  field?: string
): { data: null; error: Refusal } => ({
  data: null,
  error: { status, message, ...(field ? { field } : {}) }
});

export const DEFAULT_SETTINGS = {
  onlyAuthorizerCloses: true,
  responseHours: 4,
  reviewDays: 3,
  businessHoursStart: "09:00",
  businessHoursEnd: "18:00",
  businessDays: [1, 2, 3, 4, 5],
  defaultAssignee: null as string | null,
  teamDomains: [] as string[]
};

// ---------------------------------------------------------------------------
// Settings and lookups
// ---------------------------------------------------------------------------

/** The company's inbox settings; the defaults while it has no row. */
export async function getInboxSettings(client: Client, companyId: string) {
  const result = await client
    .from("inboxSettings")
    .select("*")
    .eq("companyId", companyId)
    .maybeSingle();
  if (result.error) return result;
  return {
    ...result,
    data: result.data ?? { companyId, ...DEFAULT_SETTINGS }
  };
}

export async function listCaseTypes(client: Client, companyId: string) {
  return client
    .from("inboxCaseType")
    .select("*")
    .eq("companyId", companyId)
    .order("name", { ascending: true });
}

export async function listAccounts(client: Client, companyId: string) {
  return client
    .from("inboxAccount")
    .select("*")
    .eq("companyId", companyId)
    .order("label", { ascending: true });
}

export async function listHolidays(client: Client, companyId: string) {
  return client
    .from("inboxHoliday")
    .select("*")
    .eq("companyId", companyId)
    .order("date", { ascending: true });
}

/** The company's active employees: who a ticket can be assigned to. */
export async function listTeam(client: Client, companyId: string) {
  return client
    .from("employees")
    .select("id, name, email, avatarUrl")
    .eq("companyId", companyId)
    .eq("active", true)
    .order("name", { ascending: true });
}

export async function getSignature(
  client: Client,
  companyId: string,
  userId: string
) {
  return client
    .from("inboxSignature")
    .select("signature")
    .eq("companyId", companyId)
    .eq("userId", userId)
    .maybeSingle();
}

/** Whether `userId` is an active employee of the company. */
async function isActiveEmployee(db: Db, companyId: string, userId: string) {
  const row = await db
    .selectFrom("employee")
    .select("id")
    .where("id", "=", userId)
    .where("companyId", "=", companyId)
    .where("active", "=", true)
    .executeTakeFirst();
  return Boolean(row);
}

async function refuseUnlessEmployee(
  db: Db,
  companyId: string,
  userId: string | null | undefined,
  field: string
) {
  if (!userId) return null;
  if (await isActiveEmployee(db, companyId, userId)) return null;
  return refuse(422, "Pick an active employee of the company", field);
}

/** Whether another user holds inbox.direction (`authorizerLookup`). */
export type IsAuthorizer = (userId: string) => Promise<boolean>;

/**
 * An authorizer reviews closes, so no rule hands them tickets. Only while the
 * company keeps closing to authorizers; `closes` is the value being saved.
 */
async function refuseAuthorizerOwner(
  db: Db,
  companyId: string,
  userIds: readonly string[],
  isAuthorizer: IsAuthorizer | undefined,
  field: string,
  closes?: boolean
) {
  if (!isAuthorizer || userIds.length === 0) return null;
  let only = closes;
  if (only === undefined) {
    const saved = await db
      .selectFrom("inboxSettings")
      .select("onlyAuthorizerCloses")
      .where("companyId", "=", companyId)
      .executeTakeFirst();
    only = saved?.onlyAuthorizerCloses ?? DEFAULT_SETTINGS.onlyAuthorizerCloses;
  }
  if (!only) return null;
  const found = await Promise.all(userIds.map((id) => isAuthorizer(id)));
  if (!found.includes(true)) return null;
  return refuse(
    422,
    "Whoever authorizes closing cannot be given tickets",
    field
  );
}

// ---------------------------------------------------------------------------
// Views and lists
// ---------------------------------------------------------------------------

type ViewContext = { userId: string; tab: InboxTab; accounts?: AccountRef[] };
type AccountRef = { id: string; channel: string; address: string };

/** Open or closed, by the tab. */
function tabPredicate(eb: ConversationEb, tab: InboxTab) {
  if (tab === "All") return eb.val(true);
  return eb("inboxConversation.status", "=", tab);
}

/** Not spam, not a notice, and waiting for a person: a chat only while a person attends it. */
function waitsPredicate(eb: ConversationEb) {
  return eb.and([
    eb("inboxConversation.isSpam", "=", false),
    eb("inboxConversation.isNoise", "=", false),
    eb.or([
      eb("inboxConversation.channel", "not in", [...CHAT_CHANNELS]),
      eb("inboxConversation.attendedBy", "=", "Person")
    ])
  ]);
}

function overduePredicate(
  eb: ConversationEb,
  nowIso: string,
  todayIso: string
): Expression<SqlBool> {
  return eb.or([
    eb.and([
      eb("inboxConversation.responseDueAt", "is not", null),
      eb("inboxConversation.responseDueAt", "<", nowIso)
    ]),
    eb.and([
      eb("inboxConversation.followUpDate", "is not", null),
      eb("inboxConversation.followUpDate", "<", todayIso)
    ])
  ]);
}

/**
 * The rows of one view. The base open filter (not spam, not a notice, waits
 * for a person) holds for every view but agent, notices and spam.
 */
function viewPredicate(
  eb: ConversationEb,
  view: InboxView,
  ctx: ViewContext & { nowIso: string; todayIso: string }
): Expression<SqlBool> {
  const tab = tabPredicate(eb, ctx.tab);
  const notNoiseOrSpam = eb.and([
    eb("inboxConversation.isSpam", "=", false),
    eb("inboxConversation.isNoise", "=", false)
  ]);
  const base = ctx.tab === "Closed" ? notNoiseOrSpam : waitsPredicate(eb);
  const open = (extra?: Expression<SqlBool>) =>
    eb.and(extra ? [tab, base, extra] : [tab, base]);

  if (view === "mine") {
    return open(eb("inboxConversation.assignee", "=", ctx.userId));
  }
  if (view === "team") return open();
  if (view === "unassigned") {
    return open(eb("inboxConversation.assignee", "is", null));
  }
  if (view === "direction") {
    return open(
      eb.or([
        eb("inboxConversation.closeProposedAt", "is not", null),
        // Handed to the viewer by someone else, and still theirs.
        eb.and([
          eb("inboxConversation.assignee", "=", ctx.userId),
          eb.exists(
            eb
              .selectFrom("inboxEvent as handed")
              .select("handed.id")
              .whereRef("handed.conversationId", "=", "inboxConversation.id")
              .whereRef("handed.companyId", "=", "inboxConversation.companyId")
              .where("handed.type", "=", "Transferred")
              .where(sql<string>`handed."data" ->> 'to'`, "=", ctx.userId)
              .where("handed.createdBy", "!=", ctx.userId)
          )
        ]),
        // Late and with nobody on it; a supplier or a system can wait.
        eb.and([
          overduePredicate(eb, ctx.nowIso, ctx.todayIso),
          eb("inboxConversation.assignee", "is", null),
          eb.or([
            eb("inboxConversation.counterparty", "is", null),
            eb("inboxConversation.counterparty", "not in", [
              "Supplier",
              "System"
            ])
          ])
        ])
      ])
    );
  }
  if (view === "agent") {
    return eb.and([
      tab,
      notNoiseOrSpam,
      eb("inboxConversation.channel", "in", [...CHAT_CHANNELS]),
      eb("inboxConversation.attendedBy", "=", "Agent")
    ]);
  }
  if (view === "notices") {
    return eb.and([
      tab,
      eb("inboxConversation.isNoise", "=", true),
      eb("inboxConversation.isSpam", "=", false)
    ]);
  }
  if (view === "spam") {
    return eb.and([tab, eb("inboxConversation.isSpam", "=", true)]);
  }
  if (view.startsWith("person:")) {
    return open(eb("inboxConversation.assignee", "=", view.slice(7)));
  }
  const account = ctx.accounts?.find((a) => a.id === view.slice(8));
  if (!account) return eb.val(false);
  return open(
    eb.and([
      eb("inboxConversation.channel", "=", account.channel as "Email"),
      eb("inboxConversation.account", "=", account.address)
    ])
  );
}

export type ListConversationsArgs = {
  view: string;
  tab: InboxTab;
  channel?: InboxChannel;
  order: InboxOrder;
  search?: string;
  group?: InboxGroup;
  limit: number;
  offset: number;
};

type TimeBounds = { nowIso: string; todayIso: string };

async function timeBounds(db: Db, companyId: string): Promise<TimeBounds> {
  const tz = await getCompanyTimeZone(db, companyId);
  return {
    nowIso: datetime.timestamp(),
    todayIso: datetime.today(tz).toString()
  };
}

async function accountRefs(db: Db, companyId: string): Promise<AccountRef[]> {
  return db
    .selectFrom("inboxAccount")
    .select(["id", "channel", "address"])
    .where("companyId", "=", companyId)
    .where("showAsView", "=", true)
    .execute();
}

const GROUP_SQL = (nowIso: string, todayIso: string) => sql<InboxGroup>`(
  CASE
    WHEN ("inboxConversation"."responseDueAt" < ${nowIso}::timestamptz
       OR "inboxConversation"."followUpDate" < ${todayIso}::date) THEN 'overdue'
    WHEN "inboxConversation"."closeProposedAt" IS NOT NULL THEN 'proposed'
    WHEN "inboxConversation"."waitingSince" IS NOT NULL THEN 'team'
    ELSE 'customer'
  END
)`;

function orderSql(order: InboxOrder) {
  switch (order) {
    case "created":
      return sql`"inboxConversation"."createdAt" DESC`;
    case "waitingSince":
      return sql`"inboxConversation"."waitingSince" ASC NULLS LAST`;
    case "followUp":
      return sql`"inboxConversation"."followUpDate" ASC NULLS LAST`;
    default:
      return sql`"inboxConversation"."lastMessageAt" DESC`;
  }
}

/**
 * One page of a view. Without `group` it returns up to 50 rows of each group
 * (one query, a window over the group) and the total of each group for «Ver
 * los N»; with `group` it pages through that group alone.
 */
export async function listConversations(
  db: Db,
  companyId: string,
  userId: string,
  args: ListConversationsArgs
): Promise<
  Out<{
    rows: ConversationRow[];
    groupTotals: Record<InboxGroup, number>;
    tabTotals: Record<InboxTab, number>;
    count: number;
  }>
> {
  const view = parseView(args.view);
  const { nowIso, todayIso } = await timeBounds(db, companyId);
  const accounts = view.startsWith("account:")
    ? await accountRefs(db, companyId)
    : [];
  const search = parseSearch(args.search);
  const group = GROUP_SQL(nowIso, todayIso);

  const inTab = (tab: InboxTab) => (eb: ConversationEb) =>
    viewPredicate(eb, view, { userId, tab, accounts, nowIso, todayIso });

  /** The channel and the search, whatever the tab. */
  const searched = () => {
    let query = db
      .selectFrom("inboxConversation")
      .where("inboxConversation.companyId", "=", companyId);
    if (args.channel) {
      query = query.where("inboxConversation.channel", "=", args.channel);
    }
    if (search?.by === "ticket") {
      query = query.where(
        "inboxConversation.ticketNumber",
        "=",
        search.ticketNumber
      );
    } else if (search?.by === "text") {
      const pattern = likePattern(foldAccents(search.text));
      query = query.where((eb) =>
        eb.or([
          contains("inboxConversation.subject", pattern),
          contains("inboxConversation.contactName", pattern),
          contains("inboxConversation.contactEmail", pattern),
          contains("inboxConversation.contactPhone", pattern),
          contains("inboxConversation.contactExternalId", pattern)
        ])
      );
    }
    return query;
  };
  const filtered = () => searched().where(inTab(args.tab));

  const totalsRows = await filtered()
    .select([group.as("group"), sql<number>`count(*)::int`.as("total")])
    // By position: the CASE carries bound parameters, and Postgres does not
    // match a GROUP BY expression whose parameters are numbered differently.
    .groupBy(sql`1`)
    .execute();
  const groupTotals: Record<InboxGroup, number> = {
    overdue: 0,
    team: 0,
    customer: 0,
    proposed: 0
  };
  for (const row of totalsRows) groupTotals[row.group] = Number(row.total);

  const tabRow = await searched()
    .select((eb) => [
      eb.fn.countAll<number>().filterWhere(inTab("Open")(eb)).as("Open"),
      eb.fn.countAll<number>().filterWhere(inTab("Closed")(eb)).as("Closed"),
      eb.fn.countAll<number>().filterWhere(inTab("All")(eb)).as("All")
    ])
    .executeTakeFirst();
  const tabTotals: Record<InboxTab, number> = {
    Open: Number(tabRow?.Open ?? 0),
    Closed: Number(tabRow?.Closed ?? 0),
    All: Number(tabRow?.All ?? 0)
  };

  let page = filtered()
    .leftJoin("user", "user.id", "inboxConversation.assignee")
    .leftJoin("inboxRead", (join) =>
      join
        .onRef("inboxRead.conversationId", "=", "inboxConversation.id")
        .onRef("inboxRead.companyId", "=", "inboxConversation.companyId")
        .on("inboxRead.userId", "=", userId)
    )
    .select([
      "inboxConversation.id",
      "inboxConversation.ticketNumber",
      "inboxConversation.channel",
      "inboxConversation.account",
      "inboxConversation.subject",
      "inboxConversation.status",
      "inboxConversation.assignee",
      "inboxConversation.attendedBy",
      "inboxConversation.contactName",
      "inboxConversation.contactEmail",
      "inboxConversation.contactPhone",
      "inboxConversation.contactExternalId",
      "inboxConversation.customerId",
      "inboxConversation.isSpam",
      "inboxConversation.isNoise",
      "inboxConversation.waitingSince",
      "inboxConversation.responseDueAt",
      "inboxConversation.followUpDate",
      "inboxConversation.followUpSetBy",
      "inboxConversation.closeProposedAt",
      "inboxConversation.lastMessageAt",
      "inboxConversation.createdAt",
      "user.fullName as assigneeName",
      group.as("group"),
      sql<boolean>`("inboxRead"."readAt" IS NULL OR "inboxRead"."readAt" < "inboxConversation"."lastMessageAt")`.as(
        "unread"
      ),
      sql<boolean>`("inboxConversation"."responseDueAt" < ${nowIso}::timestamptz)`.as(
        "responseLate"
      ),
      sql<number>`row_number() OVER (PARTITION BY ${group} ORDER BY ${orderSql(args.order)})::int`.as(
        "rank"
      )
    ]);

  if (args.group) {
    page = page.where(sql<boolean>`${group} = ${args.group}`);
  }
  const ranked = await db
    .with("page", () => page)
    .selectFrom("page")
    .selectAll()
    .$if(!args.group, (qb) => qb.where("rank", "<=", GROUP_PAGE_SIZE))
    .$if(Boolean(args.group), (qb) =>
      qb
        .where("rank", ">", args.offset)
        .where("rank", "<=", args.offset + args.limit)
    )
    .orderBy("rank")
    .execute();

  const ids = ranked.map((row) => row.id);
  const cases = await openCasesOf(db, companyId, ids);
  const rows: ConversationRow[] = ranked.map((row) => {
    const first = cases.get(row.id);
    return {
      ...(row as unknown as ConversationRow),
      waitingSince: wireTimestamp(row.waitingSince),
      responseDueAt: wireTimestamp(row.responseDueAt),
      closeProposedAt: wireTimestamp(row.closeProposedAt),
      lastMessageAt: wireTimestamp(row.lastMessageAt) ?? "",
      createdAt: wireTimestamp(row.createdAt) ?? "",
      overdueReason: row.responseLate
        ? "response"
        : row.followUpDate && String(row.followUpDate).slice(0, 10) < todayIso
          ? "followUp"
          : null,
      caseTitle: first?.title ?? null,
      caseTypeId: first?.caseTypeId ?? null,
      caseMissing: first?.missing ?? []
    };
  });
  const count = args.group
    ? groupTotals[args.group]
    : Object.values(groupTotals).reduce((a, b) => a + b, 0);
  return ok({ rows, groupTotals, tabTotals, count });
}

/**
 * Kysely hands a timestamptz back as a JS Date (the pool keeps pg's parser for
 * timestamps, see @carbon/database client.ts); the screens and the API read the
 * ISO string PostgREST sends. Serialization only, no date arithmetic.
 */
function wireTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

export type ConversationRow = {
  id: string;
  ticketNumber: number | null;
  channel: InboxChannel;
  account: string | null;
  subject: string | null;
  status: "Open" | "Closed";
  assignee: string | null;
  assigneeName: string | null;
  attendedBy: "Person" | "Agent";
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  contactExternalId: string | null;
  customerId: string | null;
  isSpam: boolean;
  isNoise: boolean;
  waitingSince: string | null;
  responseDueAt: string | null;
  followUpDate: string | null;
  followUpSetBy: string | null;
  closeProposedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
  group: InboxGroup;
  unread: boolean;
  overdueReason: "response" | "followUp" | null;
  caseTitle: string | null;
  caseTypeId: string | null;
  caseMissing: string[];
};

/** The first open case of each conversation, in one query. */
async function openCasesOf(db: Db, companyId: string, ids: string[]) {
  const out = new Map<
    string,
    { title: string | null; caseTypeId: string | null; missing: string[] }
  >();
  if (ids.length === 0) return out;
  const rows = await db
    .selectFrom("inboxCase")
    .select(["conversationId", "title", "caseTypeId", "missing"])
    .where("companyId", "=", companyId)
    .where("conversationId", "in", ids)
    .where("status", "not in", ["Closed", "Discarded"])
    .orderBy("createdAt", "asc")
    .execute();
  for (const row of rows) {
    if (!out.has(row.conversationId)) {
      out.set(row.conversationId, {
        title: row.title,
        caseTypeId: row.caseTypeId,
        missing: row.missing
      });
    }
  }
  return out;
}

export type ViewCounts = {
  direction: number;
  mine: number;
  team: number;
  unassigned: number;
  agent: number;
  notices: number;
  spam: number;
  people: { userId: string; count: number }[];
  accounts: { accountId: string; count: number }[];
};

/** The counts of every view: three aggregate statements, never one per row. */
export async function viewCounts(
  db: Db,
  companyId: string,
  userId: string
): Promise<Out<ViewCounts>> {
  const { nowIso, todayIso } = await timeBounds(db, companyId);
  const accounts = await accountRefs(db, companyId);
  const ctx = { userId, tab: "Open" as const, accounts, nowIso, todayIso };
  const counted = (view: InboxView) => (eb: ConversationEb) =>
    viewPredicate(eb, view, ctx);

  const totals = await db
    .selectFrom("inboxConversation")
    .where("companyId", "=", companyId)
    .select((eb) => [
      eb.fn
        .countAll<number>()
        .filterWhere(counted("direction")(eb))
        .as("direction"),
      eb.fn.countAll<number>().filterWhere(counted("mine")(eb)).as("mine"),
      eb.fn.countAll<number>().filterWhere(counted("team")(eb)).as("team"),
      eb.fn
        .countAll<number>()
        .filterWhere(counted("unassigned")(eb))
        .as("unassigned"),
      eb.fn.countAll<number>().filterWhere(counted("agent")(eb)).as("agent"),
      eb.fn
        .countAll<number>()
        .filterWhere(counted("notices")(eb))
        .as("notices"),
      eb.fn.countAll<number>().filterWhere(counted("spam")(eb)).as("spam")
    ])
    .executeTakeFirstOrThrow();

  const people = await db
    .selectFrom("inboxConversation")
    .where("companyId", "=", companyId)
    .where((eb) => counted("team")(eb))
    .where("assignee", "is not", null)
    .select(["assignee", (eb) => eb.fn.countAll<number>().as("count")])
    .groupBy("assignee")
    .execute();

  const perAccount = await db
    .selectFrom("inboxConversation")
    .where("companyId", "=", companyId)
    .where((eb) => counted("team")(eb))
    .where("account", "is not", null)
    .select([
      "channel",
      "account",
      (eb) => eb.fn.countAll<number>().as("count")
    ])
    .groupBy(["channel", "account"])
    .execute();

  return ok({
    direction: Number(totals.direction),
    mine: Number(totals.mine),
    team: Number(totals.team),
    unassigned: Number(totals.unassigned),
    agent: Number(totals.agent),
    notices: Number(totals.notices),
    spam: Number(totals.spam),
    people: people.flatMap((p) =>
      p.assignee ? [{ userId: p.assignee, count: Number(p.count) }] : []
    ),
    accounts: accounts.map((a) => ({
      accountId: a.id,
      count: Number(
        perAccount.find(
          (p) => p.channel === a.channel && p.account === a.address
        )?.count ?? 0
      )
    }))
  });
}

/** One conversation with everything on its page, each list oldest first. */
export async function getConversation(
  client: Client,
  db: Db,
  companyId: string,
  conversationId: string
) {
  const conversation = await client
    .from("inboxConversation")
    .select("*")
    .eq("companyId", companyId)
    .eq("id", conversationId)
    .single();
  if (conversation.error) return conversation;

  const [messages, notes, events, cases] = await Promise.all([
    client
      .from("inboxMessage")
      .select("*")
      .eq("companyId", companyId)
      .eq("conversationId", conversationId)
      .order("receivedAt", { ascending: true }),
    client
      .from("inboxNote")
      .select("*")
      .eq("companyId", companyId)
      .eq("conversationId", conversationId)
      .order("createdAt", { ascending: true }),
    client
      .from("inboxEvent")
      .select("*")
      .eq("companyId", companyId)
      .eq("conversationId", conversationId)
      .order("createdAt", { ascending: true }),
    client
      .from("inboxCase")
      .select("*")
      .eq("companyId", companyId)
      .eq("conversationId", conversationId)
      .order("createdAt", { ascending: true })
  ]);
  const failed = [messages, notes, events, cases].find((r) => r.error);
  if (failed?.error) return { data: null, error: failed.error };

  const messageIds = (messages.data ?? []).map((m) => m.id);
  // A deleted note reaches the page without its text and without its files.
  const noteIds = (notes.data ?? [])
    .filter((n) => !n.deletedAt)
    .map((n) => n.id);
  const attachments =
    messageIds.length + noteIds.length === 0
      ? []
      : (
          await sql<Database["public"]["Tables"]["inboxAttachment"]["Row"]>`
            SELECT *
            FROM "inboxAttachment"
            WHERE "companyId" = ${companyId}
              AND ("messageId" = ANY(${messageIds}::text[]) OR "noteId" = ANY(${noteIds}::text[]))
            ORDER BY "createdAt" ASC
          `.execute(db)
        ).rows.map((row) => ({
          ...row,
          createdAt: wireTimestamp(row.createdAt) ?? "",
          updatedAt: wireTimestamp(row.updatedAt)
        }));

  return {
    data: {
      conversation: conversation.data,
      messages: messages.data ?? [],
      notes: (notes.data ?? []).map((n) =>
        n.deletedAt ? { ...n, body: "" } : n
      ),
      events: events.data ?? [],
      cases: cases.data ?? [],
      attachments
    },
    error: null
  };
}

// ---------------------------------------------------------------------------
// Ticket moves
// ---------------------------------------------------------------------------

type Prev = {
  id: string;
  channel: InboxChannel;
  status: "Open" | "Closed";
  assignee: string | null;
  attendedBy: "Person" | "Agent";
  counterparty: string | null;
  customerId: string | null;
  isSpam: boolean;
  followUpDate: string | null;
  followUpSetBy: string | null;
  closeProposedAt: string | null;
  closeProposedBy: string | null;
};

type Move = {
  companyId: string;
  userId: string;
  ids: string[];
  type: EventType;
  /** The state the move starts from: names the status or flag it changes. */
  from: (eb: ConversationEb) => Expression<SqlBool>;
  /** A rule on the locked rows (who may do it). */
  allow?: (prev: Prev) => boolean;
  set: Omit<
    ConversationUpdate,
    "assignee" | "status" | "closedAt" | "closedBy"
  > & {
    assignee?: string | null | RawBuilder<string | null>;
    status?: "Open" | "Closed" | RawBuilder<"Open" | "Closed">;
    closedAt?: string | null | RawBuilder<string | null>;
    closedBy?: string | null | RawBuilder<string | null>;
  };
  data: (prev: Prev) => Record<string, unknown>;
};

export type MoveResult = { moved: string[]; skipped: string[] };

/**
 * One guarded write over many conversations: lock the rows in their from-state,
 * run ONE UPDATE that names the from-state again, then record one event per row
 * the UPDATE returned, all in one transaction. Success is counted from the rows
 * returned, so a row another request moved first is `skipped`, never counted.
 */
async function moveConversations(
  db: Db,
  move: Move,
  after?: (trx: Db, moved: string[], prevOf: Map<string, Prev>) => Promise<void>
): Promise<Out<MoveResult>> {
  const ids = [...new Set(move.ids)];
  if (ids.length === 0) return ok({ moved: [], skipped: [] });
  const now = datetime.timestamp();

  const result = await withTransaction(db, async (trx) => {
    const locked = (await trx
      .selectFrom("inboxConversation")
      .select([
        "id",
        "channel",
        "status",
        "assignee",
        "attendedBy",
        "counterparty",
        "customerId",
        "isSpam",
        "followUpDate",
        "followUpSetBy",
        "closeProposedAt",
        "closeProposedBy"
      ])
      .where("companyId", "=", move.companyId)
      .where("id", "in", ids)
      .where((eb) => move.from(eb))
      .forUpdate()
      .execute()) as unknown as Prev[];
    const allowed = locked.filter((row) => !move.allow || move.allow(row));
    if (allowed.length === 0)
      return { moved: [] as string[], prevOf: new Map<string, Prev>() };

    const updated = await trx
      .updateTable("inboxConversation")
      .set({ ...move.set, updatedBy: move.userId, updatedAt: now })
      .where("companyId", "=", move.companyId)
      .where(
        "id",
        "in",
        allowed.map((row) => row.id)
      )
      .where((eb) => move.from(eb))
      .returning("id")
      .execute();
    const moved = updated.map((row) => row.id);
    const prevOf = new Map(allowed.map((row) => [row.id, row]));
    if (moved.length > 0) {
      await insertEvents(
        trx,
        moved.map((id) => ({
          companyId: move.companyId,
          conversationId: id,
          type: move.type,
          data: move.data(prevOf.get(id) as Prev),
          createdBy: move.userId
        }))
      );
      if (after) await after(trx, moved, prevOf);
    }
    return { moved, prevOf };
  });

  return ok({
    moved: result.moved,
    skipped: ids.filter((id) => !result.moved.includes(id))
  });
}

type NewEvent = {
  companyId: string;
  conversationId: string;
  caseId?: string | null;
  type: EventType;
  data: Record<string, unknown>;
  createdBy: string;
};

async function insertEvents(trx: Db, events: NewEvent[]) {
  if (events.length === 0) return;
  await trx
    .insertInto("inboxEvent")
    .values(
      events.map((e) => ({
        companyId: e.companyId,
        conversationId: e.conversationId,
        caseId: e.caseId ?? null,
        type: e.type,
        data: toJson(e.data) as string,
        createdBy: e.createdBy
      }))
    )
    .execute();
}

type Who = { companyId: string; userId: string };

/** Give open conversations to `assignee`, who must be an active employee. */
export async function assignConversations(
  db: Db,
  who: Who & { ids: string[]; assignee: string }
) {
  const bad = await refuseUnlessEmployee(
    db,
    who.companyId,
    who.assignee,
    "assignee"
  );
  if (bad) return bad;
  return moveConversations(db, {
    ...who,
    type: "Assigned",
    from: (eb) => eb("inboxConversation.status", "=", "Open"),
    set: { assignee: who.assignee },
    data: (prev) => ({ from: prev.assignee, to: who.assignee })
  });
}

/** The caller takes open conversations. */
/**
 * Give tickets back to who had them (the undo of an assign or a take), in one
 * statement. A ticket someone moved meanwhile (its assignee is no longer
 * `from`) is left as it is.
 */
export async function restoreAssignees(
  db: Db,
  who: Who & {
    from: string;
    moves: { conversationId: string; assignee: string | null }[];
  }
) {
  const people = [
    ...new Set(who.moves.flatMap((m) => (m.assignee ? [m.assignee] : [])))
  ];
  if (people.length > 0) {
    const active = await db
      .selectFrom("employee")
      .select("id")
      .where("companyId", "=", who.companyId)
      .where("active", "=", true)
      .where("id", "in", people)
      .execute();
    if (active.length !== people.length) {
      return refuse(422, "Pick an active employee of the company", "assignee");
    }
  }
  const before = new Map(who.moves.map((m) => [m.conversationId, m.assignee]));
  const values = sql.join(
    [...before].map(([id, assignee]) => sql`(${id}::text, ${assignee}::text)`)
  );
  return moveConversations(db, {
    ...who,
    ids: [...before.keys()],
    type: "Assigned",
    from: (eb) =>
      eb.and([
        eb("inboxConversation.status", "=", "Open"),
        eb("inboxConversation.assignee", "=", who.from)
      ]),
    set: {
      assignee: sql<
        string | null
      >`(SELECT v."assignee" FROM (VALUES ${values}) AS v("id", "assignee") WHERE v."id" = "inboxConversation"."id")`
    },
    data: (prev) => ({ from: prev.assignee, to: before.get(prev.id) ?? null })
  });
}

export async function takeConversations(db: Db, who: Who & { ids: string[] }) {
  return assignConversations(db, { ...who, assignee: who.userId });
}

/** Close open conversations the actor may close (`canClose`, checked on the locked rows). */
export async function closeConversations(
  db: Db,
  who: Who & {
    ids: string[];
    actor: InboxActor;
    settings: InboxCloseSettings;
    /** The reply that closes it: its undo may reopen the ticket. */
    viaMessageId?: string;
    /** What the close takes away, kept in its event so that undo can give it back. */
    before?: BeforeClose;
  }
) {
  const now = datetime.timestamp();
  return moveConversations(db, {
    ...who,
    type: "Closed",
    from: (eb) => eb("inboxConversation.status", "=", "Open"),
    allow: (prev) => canClose(who.actor, prev, who.settings),
    set: {
      status: "Closed",
      closedAt: now,
      closedBy: who.userId,
      closeProposedAt: null,
      closeProposedBy: null,
      closeProposedNote: null
    },
    data: () => ({
      from: "Open",
      to: "Closed",
      ...(who.viaMessageId ? { viaMessageId: who.viaMessageId } : {}),
      ...(who.before ? { before: who.before } : {})
    })
  });
}

export async function reopenConversation(
  db: Db,
  who: Who & { conversationId: string; undoOfMessageId?: string }
) {
  return moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "Reopened",
    from: (eb) => eb("inboxConversation.status", "=", "Closed"),
    set: { status: "Open", closedAt: null, closedBy: null },
    data: () => ({
      from: "Closed",
      to: "Open",
      ...(who.undoOfMessageId ? { undoOfMessageId: who.undoOfMessageId } : {})
    })
  });
}

/** Propose closing an open conversation; the note says why (3 to 500 characters). */
export async function proposeClose(
  db: Db,
  who: Who & {
    conversationId: string;
    note: string;
    /** The reply that proposes it: its undo may withdraw the proposal. */
    viaMessageId?: string;
    before?: BeforeClose;
  }
) {
  const note = who.note.trim();
  if (note.length < 3 || note.length > 500) {
    return refuse(422, "The note takes 3 to 500 characters", "note");
  }
  return moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "CloseProposed",
    from: (eb) => eb("inboxConversation.status", "=", "Open"),
    set: {
      closeProposedAt: datetime.timestamp(),
      closeProposedBy: who.userId,
      closeProposedNote: note
    },
    data: (prev) => ({
      from: prev.closeProposedAt ? "CloseProposed" : "Open",
      to: "CloseProposed",
      note,
      ...(who.viaMessageId ? { viaMessageId: who.viaMessageId } : {}),
      ...(who.before ? { before: who.before } : {})
    })
  });
}

/** Send a close proposal back: clears it, with an optional reason. */
export async function returnClose(
  db: Db,
  who: Who & { conversationId: string; reason?: string; isAuthorizer?: boolean }
) {
  let forbidden = false;
  const result = await moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "CloseReturned",
    from: (eb) =>
      eb.and([
        eb("inboxConversation.status", "=", "Open"),
        eb("inboxConversation.closeProposedAt", "is not", null)
      ]),
    allow: (prev) => {
      const allowed =
        Boolean(who.isAuthorizer) || prev.closeProposedBy === who.userId;
      if (!allowed) forbidden = true;
      return allowed;
    },
    set: {
      closeProposedAt: null,
      closeProposedBy: null,
      closeProposedNote: null
    },
    data: () => ({
      from: "CloseProposed",
      to: "Open",
      ...(who.reason ? { reason: who.reason } : {})
    })
  });
  if (forbidden) {
    return refuse(
      403,
      "Only an authorizer or whoever proposed closing can return it"
    );
  }
  return result;
}

export async function markSpam(db: Db, who: Who & { ids: string[] }) {
  return moveConversations(db, {
    ...who,
    type: "Spam",
    from: (eb) => eb("inboxConversation.isSpam", "=", false),
    set: { isSpam: true },
    data: () => ({ from: false, to: true })
  });
}

export async function notSpam(db: Db, who: Who & { ids: string[] }) {
  return moveConversations(db, {
    ...who,
    type: "NotSpam",
    from: (eb) =>
      eb.or([
        eb("inboxConversation.isSpam", "=", true),
        eb("inboxConversation.isNoise", "=", true)
      ]),
    set: {
      isSpam: false,
      isNoise: false,
      status: sql<
        "Open" | "Closed"
      >`CASE WHEN "inboxConversation"."isSpam" THEN 'Open'::"inboxConversationStatus" ELSE "inboxConversation"."status" END`,
      closedAt: sql<
        string | null
      >`CASE WHEN "inboxConversation"."isSpam" THEN NULL ELSE "inboxConversation"."closedAt" END`,
      closedBy: sql<
        string | null
      >`CASE WHEN "inboxConversation"."isSpam" THEN NULL ELSE "inboxConversation"."closedBy" END`
    },
    data: () => ({ from: true, to: false })
  });
}

/**
 * Set or clear the follow-up day. `isAuthorizer` says whether a user holds
 * inbox.direction (the claims of whoever set the day before).
 */
export async function setFollowUp(
  db: Db,
  who: Who & {
    conversationId: string;
    followUpDate: string | null;
    actor: InboxActor;
    isAuthorizer: (userId: string) => Promise<boolean>;
  }
) {
  const seen = await db
    .selectFrom("inboxConversation")
    .select("followUpSetBy")
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!seen) return refuse(404, "Conversation not found");
  const setterIsAuthorizer = seen.followUpSetBy
    ? await who.isAuthorizer(seen.followUpSetBy)
    : false;
  const now = datetime.timestamp();
  const result = await moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "FollowUp",
    from: (eb) => eb("inboxConversation.status", "=", "Open"),
    allow: (prev) =>
      prev.followUpSetBy === seen.followUpSetBy &&
      canSetFollowUp(who.actor, {
        assignee: prev.assignee,
        followUpSetBy: prev.followUpSetBy,
        followUpSetByAuthorizer: setterIsAuthorizer
      }),
    set: {
      followUpDate: who.followUpDate,
      followUpSetBy: who.followUpDate ? who.userId : null,
      followUpSetAt: who.followUpDate ? now : null
    },
    data: (prev) => ({ from: prev.followUpDate, to: who.followUpDate })
  });
  if (result.data && result.data.moved.length === 0) {
    return refuse(
      409,
      "The follow-up day cannot be changed: the ticket changed, is closed, or an authorizer set it"
    );
  }
  return result;
}

/** Hand a conversation to someone else, with an optional note for them. */
const CONTACT_CONVERSATIONS = 5;

/** The newest other conversations of the same email, phone or chat profile, spam and notices left out. */
export async function listContactConversations(
  db: Db,
  who: { companyId: string; conversationId: string }
) {
  const conv = await db
    .selectFrom("inboxConversation")
    .select(["account", "contactEmail", "contactPhone", "contactExternalId"])
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!conv) return refuse(404, "Conversation not found");
  const email = conv.contactEmail?.trim().toLowerCase();
  const phone = conv.contactPhone?.trim();
  const { account, contactExternalId } = conv;
  if (!email && !phone && !contactExternalId) return ok([]);
  const rows = await db
    .selectFrom("inboxConversation")
    .select(["id", "ticketNumber", "subject", "channel", "status"])
    .where("companyId", "=", who.companyId)
    .where("id", "!=", who.conversationId)
    .where("isSpam", "=", false)
    .where("isNoise", "=", false)
    .where((eb) =>
      eb.or([
        ...(email ? [eb(sql<string>`lower("contactEmail")`, "=", email)] : []),
        ...(phone ? [eb("contactPhone", "=", phone)] : []),
        // Meta's id of a person means something on that account only.
        ...(contactExternalId
          ? [
              eb.and([
                eb("account", "=", account),
                eb("contactExternalId", "=", contactExternalId)
              ])
            ]
          : [])
      ])
    )
    .orderBy("lastMessageAt", "desc")
    .limit(CONTACT_CONVERSATIONS)
    .execute();
  return ok(rows);
}

/** Ask the model for a reply to review. Nothing is stored and nothing is sent. */
export async function draftReply(
  db: Db,
  who: { companyId: string; conversationId: string }
) {
  const modelId = getEnv("INBOX_AI_MODEL")?.trim();
  if (!modelId) return refuse(422, "The AI is not set up");
  const conv = await db
    .selectFrom("inboxConversation")
    .select(["channel", "subject"])
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!conv) return refuse(404, "Conversation not found");
  const [newest, openCase] = await Promise.all([
    db
      .selectFrom("inboxMessage")
      .select(["direction", "fromName", "bodyText"])
      .where("companyId", "=", who.companyId)
      .where("conversationId", "=", who.conversationId)
      .where("deliveryStatus", "is distinct from", "Cancelled")
      .orderBy("receivedAt", "desc")
      .limit(12)
      .execute(),
    db
      .selectFrom("inboxCase")
      .select(["title", "nextStep", "missing"])
      .where("companyId", "=", who.companyId)
      .where("conversationId", "=", who.conversationId)
      .where("status", "in", ["Team", "Waiting", "Ready"])
      .orderBy("createdAt", "asc")
      .executeTakeFirst()
  ]);
  if (newest.length === 0) return refuse(422, "There is nothing to answer yet");
  try {
    const { text } = await generateText({
      model: createOpenAI({
        apiKey: getEnv("AI_API_KEY") || "mock-key",
        baseURL: getEnv("AI_BASE_URL")
      }).chat(modelId),
      abortSignal: AbortSignal.timeout(45_000),
      maxRetries: 1,
      instructions: DRAFT_REPLY_INSTRUCTIONS,
      prompt: draftReplyPrompt(conv, newest.reverse(), openCase ?? null)
    });
    if (!text.trim()) return refuse(502, "The AI gave no draft; try again");
    return ok({ text: text.trim() });
  } catch (error) {
    noticeLogger.error("Could not draft a reply", {
      companyId: who.companyId,
      conversationId: who.conversationId,
      error
    });
    return refuse(502, "The AI gave no draft; try again");
  }
}

/** Whether the actor may move the follow-up day of a conversation (`canSetFollowUp`). */
export async function mayMoveFollowUp(
  db: Db,
  who: {
    companyId: string;
    conversationId: string;
    actor: InboxActor;
    isAuthorizer: IsAuthorizer;
  }
) {
  const conv = await db
    .selectFrom("inboxConversation")
    .select(["assignee", "followUpSetBy"])
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!conv) return false;
  return canSetFollowUp(who.actor, {
    ...conv,
    followUpSetByAuthorizer: conv.followUpSetBy
      ? await who.isAuthorizer(conv.followUpSetBy)
      : false
  });
}

export async function transfer(
  db: Db,
  who: Who & {
    conversationId: string;
    assignee: string;
    note?: string;
    /** Also sets the follow-up day; the caller checks it may (`canSetFollowUp`). */
    followUpDate?: string;
    /** Kept on the transfer's note. They need `storage`. */
    files?: UploadFile[];
    stagedFiles?: StagedFile[];
  },
  storage?: Client
) {
  const bad = await refuseUnlessEmployee(
    db,
    who.companyId,
    who.assignee,
    "assignee"
  );
  if (bad) return bad;
  const { files: small = [], stagedFiles = [], ...move } = who;
  if (!storage || small.length + stagedFiles.length === 0) {
    return moveToAssignee(db, move);
  }
  const staged = await readStagedUploads(storage, who.companyId, stagedFiles);
  try {
    if (staged.refusal) {
      return refuse(staged.refusal.status, staged.refusal.message, "files");
    }
    const files = [...small, ...staged.files];
    if (!attachmentsFit(files.map((f) => f.data.byteLength))) {
      return refuse(422, "The attachments are over 20 MB", "files");
    }
    const noteId = await newId(db, "in");
    const kept = await storeFiles(
      storage,
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        ownerId: noteId
      },
      files
    );
    if (kept.refusal) {
      return refuse(
        kept.refusal.status,
        kept.refusal.message,
        kept.refusal.field
      );
    }
    try {
      const result = await moveToAssignee(db, move, {
        id: noteId,
        stored: kept.stored
      });
      if (result.error || result.data.moved.length === 0) await kept.remove();
      return result;
    } catch (error) {
      await kept.remove();
      throw error;
    }
  } finally {
    await staged.remove();
  }
}

/** The move of a transfer and its note, in one transaction. */
async function moveToAssignee(
  db: Db,
  who: Who & {
    conversationId: string;
    assignee: string;
    note?: string;
    followUpDate?: string;
  },
  withFiles?: { id: string; stored: StoredFile[] }
) {
  const note = who.note?.trim();
  return moveConversations(
    db,
    {
      ...who,
      ids: [who.conversationId],
      type: "Transferred",
      from: (eb) => eb("inboxConversation.status", "=", "Open"),
      set: {
        assignee: who.assignee,
        ...(who.followUpDate
          ? { followUpDate: who.followUpDate, followUpSetBy: who.userId }
          : {})
      },
      data: (prev) => ({
        from: prev.assignee,
        to: who.assignee,
        ...(who.followUpDate ? { followUpDate: who.followUpDate } : {}),
        ...(note ? { note } : {})
      })
    },
    async (trx, moved) => {
      if (!note && !withFiles) return;
      await trx
        .insertInto("inboxNote")
        .values(
          moved.map((conversationId) => ({
            ...(withFiles ? { id: withFiles.id } : {}),
            companyId: who.companyId,
            conversationId,
            body: note ?? "",
            createdBy: who.userId
          }))
        )
        .execute();
      if (!withFiles) return;
      await trx
        .insertInto("inboxAttachment")
        .values(noteAttachmentRows(who, withFiles.id, withFiles.stored))
        .execute();
    }
  );
}

export async function setAttendedBy(
  db: Db,
  who: Who & { conversationId: string; attendedBy: "Person" | "Agent" }
) {
  const conv = await db
    .selectFrom("inboxConversation")
    .select("channel")
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!conv) return refuse(404, "Conversation not found");
  if (!CHAT_CHANNELS.includes(conv.channel)) {
    return refuse(422, "Only chat conversations can change who attends them");
  }
  return moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "AttendedBy",
    from: (eb) =>
      eb.and([
        eb("inboxConversation.status", "=", "Open"),
        eb("inboxConversation.channel", "in", [...CHAT_CHANNELS]),
        eb("inboxConversation.attendedBy", "!=", who.attendedBy)
      ]),
    set: {
      attendedBy: who.attendedBy,
      agentHandoffAt: null
    },
    data: (prev) => ({ from: prev.attendedBy, to: who.attendedBy })
  });
}

export async function setCounterparty(
  db: Db,
  who: Who & {
    conversationId: string;
    counterparty: "Customer" | "Supplier" | "Internal" | "System" | null;
  }
) {
  return moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "Counterparty",
    from: (eb) =>
      who.counterparty
        ? eb.or([
            eb("inboxConversation.counterparty", "is", null),
            eb("inboxConversation.counterparty", "!=", who.counterparty)
          ])
        : eb("inboxConversation.counterparty", "is not", null),
    set: { counterparty: who.counterparty },
    data: (prev) => ({ from: prev.counterparty, to: who.counterparty })
  });
}

export async function linkCustomer(
  db: Db,
  who: Who & { conversationId: string; customerId: string | null }
) {
  if (who.customerId) {
    const customer = await db
      .selectFrom("customer")
      .select("id")
      .where("id", "=", who.customerId)
      .where("companyId", "=", who.companyId)
      .executeTakeFirst();
    if (!customer) return refuse(422, "Customer not found", "customerId");
  }
  return moveConversations(db, {
    ...who,
    ids: [who.conversationId],
    type: "CustomerLinked",
    from: (eb) =>
      who.customerId
        ? eb.or([
            eb("inboxConversation.customerId", "is", null),
            eb("inboxConversation.customerId", "!=", who.customerId)
          ])
        : eb("inboxConversation.customerId", "is not", null),
    set: { customerId: who.customerId },
    data: (prev) => ({ from: prev.customerId, to: who.customerId })
  });
}

/** Mark conversations read by the caller: one upsert for the whole list. */
export async function markRead(db: Db, who: Who & { ids: string[] }) {
  const ids = [...new Set(who.ids)];
  if (ids.length === 0) return ok({ marked: [] as string[] });
  const now = datetime.timestamp();
  const rows = await db
    .insertInto("inboxRead")
    .columns(["conversationId", "userId", "companyId", "readAt"])
    .expression((eb) =>
      eb
        .selectFrom("inboxConversation")
        .select((s) => [
          "inboxConversation.id as conversationId",
          s.val(who.userId).as("userId"),
          "inboxConversation.companyId",
          s.val(now).as("readAt")
        ])
        .where("inboxConversation.companyId", "=", who.companyId)
        .where("inboxConversation.id", "in", ids)
    )
    .onConflict((oc) =>
      oc
        .columns(["conversationId", "userId", "companyId"])
        .doUpdateSet({ readAt: now })
    )
    .returning("conversationId")
    .execute();
  return ok({ marked: rows.map((r) => r.conversationId) });
}

// ---------------------------------------------------------------------------
// Notes and cases
// ---------------------------------------------------------------------------

async function conversationExists(db: Db, companyId: string, id: string) {
  const row = await db
    .selectFrom("inboxConversation")
    .select("id")
    .where("id", "=", id)
    .where("companyId", "=", companyId)
    .executeTakeFirst();
  return Boolean(row);
}

async function caseOf(
  db: Db,
  companyId: string,
  conversationId: string,
  caseId: string
) {
  return db
    .selectFrom("inboxCase")
    .select(["id", "status", "caseTypeId", "title"])
    .where("id", "=", caseId)
    .where("conversationId", "=", conversationId)
    .where("companyId", "=", companyId)
    .executeTakeFirst();
}

/**
 * An internal note, with its files. The files are stored first (the note's id
 * is in their path), then the note and its attachment rows are written in one
 * transaction; a failure removes the stored files.
 */
export async function addNote(
  db: Db,
  storage: Client,
  who: Who & {
    conversationId: string;
    caseId?: string;
    body: string;
    files?: UploadFile[];
    stagedFiles?: StagedFile[];
  }
) {
  const staged = await readStagedUploads(
    storage,
    who.companyId,
    who.stagedFiles ?? []
  );
  if (staged.refusal) {
    return refuse(staged.refusal.status, staged.refusal.message, "files");
  }
  try {
    return await writeNote(db, storage, {
      ...who,
      files: [...(who.files ?? []), ...staged.files]
    });
  } finally {
    await staged.remove();
  }
}

async function writeNote(
  db: Db,
  storage: Client,
  who: Who & {
    conversationId: string;
    caseId?: string;
    body: string;
    files?: UploadFile[];
  }
) {
  const files = who.files ?? [];
  if (!attachmentsFit(files.map((f) => f.data.byteLength))) {
    return refuse(422, "The attachments are over 20 MB", "files");
  }
  if (!who.body.trim() && files.length === 0) {
    return refuse(422, "Write the note", "body");
  }
  if (!(await conversationExists(db, who.companyId, who.conversationId))) {
    return refuse(404, "Conversation not found");
  }
  if (
    who.caseId &&
    !(await caseOf(db, who.companyId, who.conversationId, who.caseId))
  ) {
    return refuse(404, "Case not found", "caseId");
  }
  const noteId = await newId(db, "in");
  const storedFiles = await storeFiles(
    storage,
    {
      companyId: who.companyId,
      conversationId: who.conversationId,
      ownerId: noteId
    },
    files
  );
  if (storedFiles.refusal) {
    return refuse(
      storedFiles.refusal.status,
      storedFiles.refusal.message,
      storedFiles.refusal.field
    );
  }
  try {
    await withTransaction(db, async (trx) => {
      await trx
        .insertInto("inboxNote")
        .values({
          id: noteId,
          companyId: who.companyId,
          conversationId: who.conversationId,
          caseId: who.caseId ?? null,
          body: who.body,
          createdBy: who.userId
        })
        .execute();
      if (storedFiles.stored.length > 0) {
        await trx
          .insertInto("inboxAttachment")
          .values(noteAttachmentRows(who, noteId, storedFiles.stored))
          .execute();
      }
    });
  } catch (error) {
    await storedFiles.remove();
    throw error;
  }
  return ok({ id: noteId });
}

async function activeCaseType(db: Db, companyId: string, caseTypeId: string) {
  const row = await db
    .selectFrom("inboxCaseType")
    .select("id")
    .where("id", "=", caseTypeId)
    .where("companyId", "=", companyId)
    .where("active", "=", true)
    .executeTakeFirst();
  return Boolean(row);
}

export async function openCase(
  db: Db,
  who: Who & { conversationId: string; caseTypeId?: string; title: string }
) {
  if (
    who.caseTypeId &&
    !(await activeCaseType(db, who.companyId, who.caseTypeId))
  ) {
    return refuse(422, "Case type not found", "caseTypeId");
  }
  return withTransaction(db, async (trx) => {
    const conv = await trx
      .selectFrom("inboxConversation")
      .select("id")
      .where("id", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!conv) return refuse(404, "Conversation not found");
    const created = await trx
      .insertInto("inboxCase")
      .values({
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseTypeId: who.caseTypeId ?? null,
        title: who.title,
        createdBy: who.userId
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseId: created.id,
        type: "CaseOpened",
        data: {
          from: null,
          to: "Team",
          title: who.title,
          caseTypeId: who.caseTypeId ?? null
        },
        createdBy: who.userId
      }
    ]);
    return ok({ id: created.id });
  });
}

export async function setCaseType(
  db: Db,
  who: Who & {
    conversationId: string;
    caseId: string;
    caseTypeId: string | null;
  }
) {
  if (
    who.caseTypeId &&
    !(await activeCaseType(db, who.companyId, who.caseTypeId))
  ) {
    return refuse(422, "Case type not found", "caseTypeId");
  }
  return withTransaction(db, async (trx) => {
    const current = await trx
      .selectFrom("inboxCase")
      .select(["id", "caseTypeId", "status"])
      .where("id", "=", who.caseId)
      .where("conversationId", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) return refuse(404, "Case not found");
    const updated = await trx
      .updateTable("inboxCase")
      .set({
        caseTypeId: who.caseTypeId,
        typeConfirmedBy: who.userId,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", who.caseId)
      .where("companyId", "=", who.companyId)
      .where("status", "=", current.status)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(409, "The case changed; reload it");
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseId: who.caseId,
        type: "CaseType",
        data: { from: current.caseTypeId, to: who.caseTypeId },
        createdBy: who.userId
      }
    ]);
    return ok({ id: who.caseId });
  });
}

export async function setCaseStatus(
  db: Db,
  who: Who & {
    conversationId: string;
    caseId: string;
    status: "Team" | "Waiting" | "Ready" | "Closed" | "Discarded";
    closeNote?: string;
    /** Business days until a waiting case comes back; the company's review days otherwise. */
    returnInDays?: number;
    actor: InboxActor;
    settings: InboxCloseSettings;
  }
) {
  if (who.status === "Discarded") {
    return refuse(422, "Discard a case with its reason", "status");
  }
  return withTransaction(db, async (trx) => {
    // The conversation first, then its case: the order every other writer takes.
    const conv = await trx
      .selectFrom("inboxConversation")
      .select(["id", "channel", "status", "assignee"])
      .where("id", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!conv) return refuse(404, "Conversation not found");
    const current = await trx
      .selectFrom("inboxCase")
      .select(["id", "status"])
      .where("id", "=", who.caseId)
      .where("conversationId", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) return refuse(404, "Case not found");
    if (current.status === "Discarded" || current.status === who.status) {
      return refuse(409, "The case is already there or was discarded");
    }
    if (who.status === "Closed" && !canClose(who.actor, conv, who.settings)) {
      return refuse(403, "You may not close this ticket: propose closing it");
    }
    const now = datetime.timestamp();
    // An open case never sits in a closed ticket: bringing it back reopens the ticket.
    if (who.status !== "Closed" && conv.status === "Closed") {
      const reopened = await trx
        .updateTable("inboxConversation")
        .set({
          status: "Open",
          closedAt: null,
          closedBy: null,
          updatedBy: who.userId,
          updatedAt: now
        })
        .where("id", "=", who.conversationId)
        .where("companyId", "=", who.companyId)
        .where("status", "=", "Closed")
        .returning("id")
        .execute();
      if (reopened.length === 0) {
        return refuse(409, "The ticket changed; reload it");
      }
      await insertEvents(trx, [
        {
          companyId: who.companyId,
          conversationId: who.conversationId,
          type: "Reopened",
          data: { from: "Closed", to: "Open" },
          createdBy: who.userId
        }
      ]);
    }
    const days = who.returnInDays;
    const updated = await trx
      .updateTable("inboxCase")
      .set({
        status: who.status,
        closeNote: who.status === "Ready" ? (who.closeNote ?? null) : undefined,
        closedAt: who.status === "Closed" ? now : null,
        closedBy: who.status === "Closed" ? who.userId : null,
        reviewAt:
          who.status === "Waiting"
            ? sql<string>`inbox_business_add(${who.companyId}, now(), ${
                days
                  ? sql`${days * REVIEW_DAY_HOURS}::int`
                  : sql`COALESCE((SELECT "reviewDays" FROM "inboxSettings" WHERE "companyId" = ${who.companyId}), ${DEFAULT_SETTINGS.reviewDays}::int) * ${REVIEW_DAY_HOURS}::int`
              })`
            : null,
        updatedBy: who.userId,
        updatedAt: now
      })
      .where("id", "=", who.caseId)
      .where("companyId", "=", who.companyId)
      .where("status", "=", current.status)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(409, "The case changed; reload it");
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseId: who.caseId,
        type: "CaseStatus",
        data: { from: current.status, to: who.status },
        createdBy: who.userId
      }
    ]);
    if (who.status === "Closed" && conv.status === "Open") {
      const open = await trx
        .selectFrom("inboxCase")
        .select("id")
        .where("conversationId", "=", who.conversationId)
        .where("companyId", "=", who.companyId)
        .where("status", "in", ["Team", "Waiting", "Ready"])
        .limit(1)
        .execute();
      if (open.length === 0) {
        const closed = await trx
          .updateTable("inboxConversation")
          .set({
            status: "Closed",
            closedAt: now,
            closedBy: who.userId,
            updatedBy: who.userId,
            updatedAt: now
          })
          .where("id", "=", who.conversationId)
          .where("companyId", "=", who.companyId)
          .where("status", "=", "Open")
          .returning("id")
          .execute();
        if (closed.length > 0) {
          await insertEvents(trx, [
            {
              companyId: who.companyId,
              conversationId: who.conversationId,
              type: "Closed",
              data: { from: "Open", to: "Closed" },
              createdBy: who.userId
            }
          ]);
        }
      }
    }
    return ok({ id: who.caseId, from: current.status });
  });
}

export async function setCaseFields(
  db: Db,
  who: Who & {
    conversationId: string;
    caseId: string;
    nextStep?: string | null;
    missing?: string[];
    quoteId?: string | null;
    salesOrderId?: string | null;
  }
) {
  const linking = who.quoteId !== undefined || who.salesOrderId !== undefined;
  if (linking) {
    // A finished case keeps the documents it ended with.
    const current = await caseOf(
      db,
      who.companyId,
      who.conversationId,
      who.caseId
    );
    if (!current) return refuse(404, "Case not found");
    if (current.status === "Closed" || current.status === "Discarded") {
      return refuse(409, "The case is closed: its links cannot change");
    }
  }
  if (who.quoteId) {
    const quote = await db
      .selectFrom("quote")
      .select("id")
      .where("id", "=", who.quoteId)
      .where("companyId", "=", who.companyId)
      .executeTakeFirst();
    if (!quote) return refuse(422, "Quote not found", "quoteId");
  }
  if (who.salesOrderId) {
    const order = await db
      .selectFrom("salesOrder")
      .select("id")
      .where("id", "=", who.salesOrderId)
      .where("companyId", "=", who.companyId)
      .executeTakeFirst();
    if (!order) return refuse(422, "Sales order not found", "salesOrderId");
  }
  const set: Updateable<KyselyDatabase["inboxCase"]> = {
    updatedBy: who.userId,
    updatedAt: datetime.timestamp()
  };
  if (who.nextStep !== undefined) set.nextStep = who.nextStep;
  if (who.missing !== undefined) set.missing = who.missing;
  if (who.quoteId !== undefined) set.quoteId = who.quoteId;
  if (who.salesOrderId !== undefined) set.salesOrderId = who.salesOrderId;
  const updated = await db
    .updateTable("inboxCase")
    .set(set)
    .where("id", "=", who.caseId)
    .where("conversationId", "=", who.conversationId)
    .where("companyId", "=", who.companyId)
    .returning("id")
    .execute();
  if (updated.length === 0) return refuse(404, "Case not found");
  return ok({ id: who.caseId });
}

export type WhatsappTemplate = {
  name: string;
  language: string;
  body: string | null;
  /** Distinct `{{n}}` placeholders. The sender job passes no values, so a template with any cannot be sent. */
  variables: number;
};

/** The gateway's address and key (the same variables the sender job reads), or null when this deployment has none. */
export function whatsappGateway(): { base: string; key: string } | null {
  const key = getEnv("NEERO_API_KEY")?.trim();
  if (!key) return null;
  const base = (
    getEnv("NEERO_API_URL")?.trim() || "https://api.neero.ai"
  ).replace(/\/$/, "");
  return { base, key };
}

/** The approved templates in the gateway's `{ data: { templates } }` answer; the rest cannot be sent. */
export function approvedTemplates(payload: unknown): WhatsappTemplate[] {
  const list = (payload as { data?: { templates?: unknown } } | null)?.data
    ?.templates;
  if (!Array.isArray(list)) return [];
  const out: WhatsappTemplate[] = [];
  for (const raw of list) {
    const t = raw as {
      name?: unknown;
      language?: unknown;
      status?: unknown;
      components?: Array<{ type?: unknown; text?: unknown }>;
    } | null;
    if (
      !t ||
      t.status !== "APPROVED" ||
      typeof t.name !== "string" ||
      typeof t.language !== "string"
    ) {
      continue;
    }
    const body = t.components?.find((c) => c.type === "BODY")?.text;
    const text = typeof body === "string" ? body : null;
    out.push({
      name: t.name,
      language: t.language,
      body: text,
      variables: new Set(text?.match(/\{\{\s*\w+\s*\}\}/g) ?? []).size
    });
  }
  return out;
}

/**
 * The approved templates of the number a WhatsApp conversation is on.
 * `gateway` and `fetcher` are injected so a test never reaches the network.
 */
export async function listWhatsappTemplates(
  db: Db,
  who: { companyId: string; conversationId: string },
  gateway: { base: string; key: string } | null,
  fetcher: typeof fetch = fetch
): Promise<Out<WhatsappTemplate[]>> {
  const conv = await db
    .selectFrom("inboxConversation")
    .select(["channel", "account"])
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .executeTakeFirst();
  if (!conv) return refuse(404, "Conversation not found");
  if (conv.channel !== "WhatsApp" || !conv.account) {
    return refuse(422, "This is not a WhatsApp conversation");
  }
  if (!gateway) return refuse(503, "The WhatsApp gateway is not configured");
  try {
    const res = await fetcher(
      `${gateway.base}/api/templates?phoneNumberId=${encodeURIComponent(conv.account)}`,
      {
        headers: { "x-neero-api-key": gateway.key },
        signal: AbortSignal.timeout(15_000)
      }
    );
    if (!res.ok) {
      noticeLogger.warning("The gateway could not list templates", {
        status: res.status
      });
      return refuse(502, "The templates could not be read");
    }
    return ok(approvedTemplates(await res.json().catch(() => null)));
  } catch (error) {
    noticeLogger.warning("The gateway could not list templates", { error });
    return refuse(502, "The templates could not be read");
  }
}

export type LinkDocumentType = "quote" | "salesOrder";

/**
 * Quotes or sales orders of THIS company whose readable id contains `term`,
 * newest first, for the ticket panel's link search. The id is the document's
 * own number (`quoteId`, `salesOrderId`), never the row key.
 */
export async function searchLinkDocuments(
  db: Db,
  who: {
    companyId: string;
    documentType: LinkDocumentType;
    term: string;
    /** With no term, the newest documents of this customer are offered. */
    customerId?: string;
  }
) {
  const term = who.term.trim();
  const suggest = term.length === 0 && Boolean(who.customerId);
  if (term.length < 2 && !suggest) return ok([] as LinkDocument[]);
  const rows: LinkDocument[] =
    who.documentType === "quote"
      ? await db
          .selectFrom("quote")
          .select(["id", "quoteId as readableId", "customerId"])
          .where("companyId", "=", who.companyId)
          .where((eb) =>
            suggest
              ? eb("customerId", "=", who.customerId as string)
              : eb("quoteId", "ilike", likePattern(term))
          )
          .orderBy("createdAt", "desc")
          .limit(LINK_SEARCH_LIMIT)
          .execute()
      : await db
          .selectFrom("salesOrder")
          .select(["id", "salesOrderId as readableId", "customerId"])
          .where("companyId", "=", who.companyId)
          .where((eb) =>
            suggest
              ? eb("customerId", "=", who.customerId as string)
              : eb("salesOrderId", "ilike", likePattern(term))
          )
          .orderBy("createdAt", "desc")
          .limit(LINK_SEARCH_LIMIT)
          .execute();
  return ok(rows);
}

export type LinkDocument = {
  id: string;
  readableId: string;
  customerId: string;
};

/** Business hours in a review day (as `inbox_message_effects` counts them). */
const REVIEW_DAY_HOURS = 9;

const LINK_SEARCH_LIMIT = 10;

export async function discardCase(
  db: Db,
  who: Who & { conversationId: string; caseId: string; reason: string }
) {
  return withTransaction(db, async (trx) => {
    const current = await trx
      .selectFrom("inboxCase")
      .select(["id", "status"])
      .where("id", "=", who.caseId)
      .where("conversationId", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!current) return refuse(404, "Case not found");
    if (current.status === "Discarded")
      return refuse(409, "The case was already discarded");
    const updated = await trx
      .updateTable("inboxCase")
      .set({
        status: "Discarded",
        discardReason: who.reason,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", who.caseId)
      .where("companyId", "=", who.companyId)
      .where("status", "=", current.status)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(409, "The case changed; reload it");
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseId: who.caseId,
        type: "CaseDiscarded",
        data: { from: current.status, to: "Discarded", reason: who.reason },
        createdBy: who.userId
      }
    ]);
    return ok({ id: who.caseId });
  });
}

/** Fold a case into another of the same conversation: its messages and notes move with it. */
export async function mergeCase(
  db: Db,
  who: Who & { conversationId: string; caseId: string; intoCaseId: string }
) {
  return withTransaction(db, async (trx) => {
    const rows = await trx
      .selectFrom("inboxCase")
      .select(["id", "status"])
      .where("conversationId", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .where("id", "in", [who.caseId, who.intoCaseId])
      .forUpdate()
      .execute();
    const source = rows.find((r) => r.id === who.caseId);
    const target = rows.find((r) => r.id === who.intoCaseId);
    if (!source || !target) return refuse(404, "Case not found");
    if (source.status === "Discarded" || target.status === "Discarded") {
      return refuse(409, "A discarded case cannot be merged");
    }
    const updated = await trx
      .updateTable("inboxCase")
      .set({
        status: "Discarded",
        mergedIntoId: who.intoCaseId,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", who.caseId)
      .where("companyId", "=", who.companyId)
      .where("status", "=", source.status)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(409, "The case changed; reload it");
    await trx
      .updateTable("inboxMessage")
      .set({ caseId: who.intoCaseId })
      .where("companyId", "=", who.companyId)
      .where("caseId", "=", who.caseId)
      .execute();
    await trx
      .updateTable("inboxNote")
      .set({ caseId: who.intoCaseId })
      .where("companyId", "=", who.companyId)
      .where("caseId", "=", who.caseId)
      .execute();
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: who.conversationId,
        caseId: who.caseId,
        type: "CaseMerged",
        data: { from: source.status, to: "Discarded", into: who.intoCaseId },
        createdBy: who.userId
      }
    ]);
    return ok({ id: who.intoCaseId });
  });
}

/**
 * An internal ticket: Para = assignee, Qué = subject, Para cuándo = follow-up
 * day (the 18:00 due time is display only), Detalle = the first note.
 */
export async function createInternalTicket(
  db: Db,
  storage: Client,
  who: Who & {
    assignee: string;
    subject: string;
    followUpDate: string;
    detail?: string;
    files?: UploadFile[];
  }
) {
  const files = who.files ?? [];
  if (!attachmentsFit(files.map((f) => f.data.byteLength))) {
    return refuse(422, "The attachments are over 20 MB", "files");
  }
  const bad = await refuseUnlessEmployee(
    db,
    who.companyId,
    who.assignee,
    "assignee"
  );
  if (bad) return bad;
  const now = datetime.timestamp();
  const conversationId = await newId(db, "ic");
  const noteId = await newId(db, "in");
  const storedFiles = await storeFiles(
    storage,
    { companyId: who.companyId, conversationId, ownerId: noteId },
    files
  );
  if (storedFiles.refusal) {
    return refuse(
      storedFiles.refusal.status,
      storedFiles.refusal.message,
      storedFiles.refusal.field
    );
  }
  try {
    return await insertInternalTicket(db, {
      who,
      now,
      conversationId,
      noteId,
      stored: storedFiles.stored
    });
  } catch (error) {
    await storedFiles.remove();
    throw error;
  }
}

async function insertInternalTicket(
  db: Db,
  args: {
    who: Who & {
      assignee: string;
      subject: string;
      followUpDate: string;
      detail?: string;
    };
    now: ReturnType<typeof datetime.timestamp>;
    conversationId: string;
    noteId: string;
    stored: StoredFile[];
  }
) {
  const { who, now, conversationId, noteId, stored } = args;
  return withTransaction(db, async (trx) => {
    const created = await trx
      .insertInto("inboxConversation")
      .values({
        id: conversationId,
        companyId: who.companyId,
        channel: "Internal",
        subject: who.subject,
        status: "Open",
        assignee: who.assignee,
        followUpDate: who.followUpDate,
        followUpSetBy: who.userId,
        followUpSetAt: now,
        waitingSince: now,
        lastMessageAt: now,
        createdBy: who.userId
      })
      .returning(["id", "ticketNumber"])
      .executeTakeFirstOrThrow();
    if (who.detail?.trim() || stored.length > 0) {
      await trx
        .insertInto("inboxNote")
        .values({
          id: noteId,
          companyId: who.companyId,
          conversationId: created.id,
          body: who.detail?.trim() ?? "",
          createdBy: who.userId
        })
        .execute();
      if (stored.length > 0) {
        await trx
          .insertInto("inboxAttachment")
          .values(noteAttachmentRows(who, noteId, stored))
          .execute();
      }
    }
    await insertEvents(trx, [
      {
        companyId: who.companyId,
        conversationId: created.id,
        type: "Assigned",
        data: { from: null, to: who.assignee },
        createdBy: who.userId
      }
    ]);
    return ok({ id: created.id, ticketNumber: created.ticketNumber });
  });
}

// ---------------------------------------------------------------------------
// Settings writes
// ---------------------------------------------------------------------------

export async function upsertInboxSettings(
  db: Db,
  who: Who & {
    values: {
      onlyAuthorizerCloses?: boolean;
      responseHours?: number;
      reviewDays?: number;
      businessHoursStart?: string;
      businessHoursEnd?: string;
      businessDays?: number[];
      defaultAssignee?: string | null;
      teamDomains?: string[];
    };
    isAuthorizer?: IsAuthorizer;
  }
) {
  const bad =
    (await refuseUnlessEmployee(
      db,
      who.companyId,
      who.values.defaultAssignee,
      "defaultAssignee"
    )) ??
    (await refuseAuthorizerOwner(
      db,
      who.companyId,
      who.values.defaultAssignee ? [who.values.defaultAssignee] : [],
      who.isAuthorizer,
      "defaultAssignee",
      who.values.onlyAuthorizerCloses
    ));
  if (bad) return bad;
  const now = datetime.timestamp();
  const row = await db
    .insertInto("inboxSettings")
    .values({
      companyId: who.companyId,
      ...who.values,
      updatedBy: who.userId,
      updatedAt: now
    })
    .onConflict((oc) =>
      oc
        .column("companyId")
        .doUpdateSet({ ...who.values, updatedBy: who.userId, updatedAt: now })
    )
    .returning("companyId")
    .executeTakeFirstOrThrow();
  return ok({ companyId: row.companyId });
}

export async function addHoliday(
  db: Db,
  who: Who & { date: string; name: string }
) {
  const now = datetime.timestamp();
  await db
    .insertInto("inboxHoliday")
    .values({
      companyId: who.companyId,
      date: who.date,
      name: who.name,
      createdBy: who.userId
    })
    .onConflict((oc) =>
      oc
        .columns(["companyId", "date"])
        .doUpdateSet({ name: who.name, updatedBy: who.userId, updatedAt: now })
    )
    .execute();
  return ok({ date: who.date });
}

export async function removeHoliday(db: Db, who: Who & { date: string }) {
  const removed = await db
    .deleteFrom("inboxHoliday")
    .where("companyId", "=", who.companyId)
    .where("date", "=", who.date)
    .returning("date")
    .execute();
  if (removed.length === 0) return refuse(404, "Holiday not found");
  return ok({ date: who.date });
}

type AccountValues = {
  id?: string;
  channel: InboxChannel;
  address: string;
  label: string;
  showAsView: boolean;
  agentEnabled: boolean;
  classifyCaseTypes: boolean;
  isDefault: boolean;
  active: boolean;
};

export async function upsertAccount(
  db: Db,
  who: Who & { values: AccountValues }
) {
  const { id, ...values } = who.values;
  const now = datetime.timestamp();
  return withTransaction(db, async (trx) => {
    // One default per channel: the unique index refuses a second.
    if (values.isDefault) {
      let clear = trx
        .updateTable("inboxAccount")
        .set({ isDefault: false })
        .where("companyId", "=", who.companyId)
        .where("channel", "=", values.channel)
        .where("isDefault", "=", true);
      if (id) clear = clear.where("id", "!=", id);
      await clear.execute();
    }
    if (id) {
      const updated = await trx
        .updateTable("inboxAccount")
        .set({ ...values, updatedBy: who.userId, updatedAt: now })
        .where("id", "=", id)
        .where("companyId", "=", who.companyId)
        .returning("id")
        .execute();
      if (updated.length === 0) return refuse(404, "Account not found");
      return ok({ id });
    }
    const created = await trx
      .insertInto("inboxAccount")
      .values({ ...values, companyId: who.companyId, createdBy: who.userId })
      .returning("id")
      .executeTakeFirstOrThrow();
    return ok({ id: created.id });
  });
}

export async function deleteAccount(db: Db, who: Who & { id: string }) {
  const removed = await db
    .deleteFrom("inboxAccount")
    .where("id", "=", who.id)
    .where("companyId", "=", who.companyId)
    .returning("id")
    .execute();
  if (removed.length === 0) return refuse(404, "Account not found");
  return ok({ id: who.id });
}

export async function upsertCaseType(
  db: Db,
  who: Who & {
    values: {
      id?: string;
      name: string;
      defaultAssignee?: string | null;
      active: boolean;
    };
    isAuthorizer?: IsAuthorizer;
  }
) {
  const { id, ...values } = who.values;
  const bad =
    (await refuseUnlessEmployee(
      db,
      who.companyId,
      values.defaultAssignee,
      "defaultAssignee"
    )) ??
    (await refuseAuthorizerOwner(
      db,
      who.companyId,
      values.defaultAssignee ? [values.defaultAssignee] : [],
      who.isAuthorizer,
      "defaultAssignee"
    ));
  if (bad) return bad;
  if (id) {
    const updated = await db
      .updateTable("inboxCaseType")
      .set({
        ...values,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", id)
      .where("companyId", "=", who.companyId)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(404, "Case type not found");
    return ok({ id });
  }
  const created = await db
    .insertInto("inboxCaseType")
    .values({ ...values, companyId: who.companyId, createdBy: who.userId })
    .returning("id")
    .executeTakeFirstOrThrow();
  return ok({ id: created.id });
}

export async function deleteCaseType(db: Db, who: Who & { id: string }) {
  const removed = await db
    .deleteFrom("inboxCaseType")
    .where("id", "=", who.id)
    .where("companyId", "=", who.companyId)
    .returning("id")
    .execute();
  if (removed.length === 0) return refuse(404, "Case type not found");
  return ok({ id: who.id });
}

/** The caller's own signature. */
export async function upsertSignature(
  db: Db,
  who: Who & { signature: string }
) {
  const now = datetime.timestamp();
  await db
    .insertInto("inboxSignature")
    .values({
      companyId: who.companyId,
      userId: who.userId,
      signature: who.signature,
      updatedAt: now
    })
    .onConflict((oc) =>
      oc
        .columns(["userId", "companyId"])
        .doUpdateSet({ signature: who.signature, updatedAt: now })
    )
    .execute();
  return ok({ userId: who.userId });
}

// ---------------------------------------------------------------------------
// The caller's rights
// ---------------------------------------------------------------------------

/** The caller as the pure rules see them: who, and their level on inbox.direction. */
export function actorOf(ctx: ServiceContext): InboxActor {
  const direction = ctx.can({ "inbox.direction": "Edit" })
    ? "Edit"
    : ctx.can({ "inbox.direction": "View" })
      ? "View"
      : "None";
  return { userId: ctx.auditUserId, direction };
}

/** Whether another user holds inbox.direction (reads their claims, cached). */
export function authorizerLookup(companyId: string) {
  return async (userId: string): Promise<boolean> => {
    const claims = await getUserClaims(userId, companyId);
    return holdsGate(
      claims.permissions,
      { "inbox.direction": "View" },
      companyId
    );
  };
}

/** The company and user a write records. */
export function whoOf(ctx: Pick<ServiceContext, "company" | "auditUserId">) {
  return { companyId: ctx.company.id, userId: ctx.auditUserId };
}

// ---------------------------------------------------------------------------
// The conversation page: replies, undo, notes, bodies
// ---------------------------------------------------------------------------

/** An instant column as an ISO string with a Z, whatever the driver does with timestamptz. */
const isoText = (column: string) =>
  sql<
    string | null
  >`to_char(${sql.ref(column)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** A file read from a form, ready to store. */
export type UploadFile = {
  name: string;
  contentType: string | null;
  data: Uint8Array<ArrayBuffer>;
};

/** The files of a form field as `UploadFile`s; empty parts are dropped. */
export async function readUploads(
  files: ReadonlyArray<File | undefined> | undefined
): Promise<UploadFile[]> {
  return Promise.all(
    (files ?? [])
      .filter((file): file is File => !!file && file.size > 0)
      .map(async (file) => ({
        name: file.name,
        contentType: file.type || null,
        data: new Uint8Array(await file.arrayBuffer())
      }))
  );
}

type StoredFile = {
  name: string;
  contentType: string | null;
  size: number;
  path: string;
};

/** Text search that ignores case and accents, on a pattern already folded by `foldAccents`. */
const contains = (column: string, pattern: string) =>
  sql<boolean>`translate(lower(${sql.ref(column)}), ${sql.lit(ACCENTED)}, ${sql.lit(UNACCENTED)}) like ${pattern}`;

/**
 * Store files under `<companyId>/inbox/<conversationId>/<ownerId>/` (the owner
 * is the message or the note the attachment rows will point at). On the first
 * failure the ones already stored are removed and a refusal comes back.
 */
async function storeFiles(
  storage: Client,
  where: { companyId: string; conversationId: string; ownerId: string },
  files: UploadFile[]
): Promise<
  | { stored: StoredFile[]; remove: () => Promise<void>; refusal: null }
  | { refusal: Refusal }
> {
  const stored: StoredFile[] = [];
  const bucket = companyStorage(storage).company(where.companyId);
  const remove = async () => {
    if (stored.length === 0) return;
    await bucket.remove(stored.map((f) => f.path));
  };
  const taken = new Set<string>();
  for (const [index, file] of files.entries()) {
    let name = storageFileName(file.name);
    if (taken.has(name)) name = `${index + 1}-${name}`;
    taken.add(name);
    const path = `${where.companyId}/inbox/${where.conversationId}/${where.ownerId}/${name}`;
    if (!path.startsWith(`${where.companyId}/`) || isUnsafeStoragePath(path)) {
      await remove();
      return {
        refusal: {
          status: 422,
          message: `Invalid file path for ${file.name}`,
          field: "files"
        }
      };
    }
    const uploaded = await bucket.upload(path, file.data, {
      upsert: true,
      contentType: file.contentType ?? "application/octet-stream"
    });
    if (uploaded.error) {
      await remove();
      return {
        refusal: {
          status: 502,
          message: `Could not store ${file.name}`,
          field: "files"
        }
      };
    }
    stored.push({
      name: file.name,
      contentType: file.contentType,
      size: file.data.byteLength,
      path
    });
  }
  return { stored, remove, refusal: null };
}

type StoredRow = {
  id: string;
  name: string;
  contentType: string | null;
  size: number | null;
  storagePath: string | null;
};

/**
 * Files of this conversation's messages to send again. Each id is read with the
 * company AND joined to a message of the same conversation: a foreign or unknown
 * id refuses the whole send, and so does a file whose bytes are not stored.
 */
async function loadForwardable(
  db: Db,
  companyId: string,
  conversationId: string,
  ids: readonly string[]
): Promise<
  { rows: StoredRow[]; refusal: null } | { rows: never[]; refusal: Refusal }
> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return { rows: [], refusal: null };
  const rows = await db
    .selectFrom("inboxAttachment as a")
    .innerJoin("inboxMessage as m", (join) =>
      join
        .onRef("m.id", "=", "a.messageId")
        .onRef("m.companyId", "=", "a.companyId")
    )
    .select(["a.id", "a.name", "a.contentType", "a.size", "a.storagePath"])
    .where("a.companyId", "=", companyId)
    .where("m.conversationId", "=", conversationId)
    .where("a.id", "in", wanted)
    .orderBy("a.createdAt", "asc")
    .orderBy("a.id", "asc")
    .execute();
  if (rows.length !== wanted.length) {
    return {
      rows: [],
      refusal: {
        status: 422,
        message: "A file to forward is not in this conversation",
        field: "attachmentIds"
      }
    };
  }
  const missing = rows.find((r) => !r.storagePath);
  if (missing) {
    return {
      rows: [],
      refusal: {
        status: 422,
        message: `${missing.name} has no stored file and cannot be sent`,
        field: "attachmentIds"
      }
    };
  }
  return { rows, refusal: null };
}

/**
 * Copy stored objects (within the private bucket) to the folder of a new
 * message, the way `storeFiles` places uploads. On the first failure the copies
 * already made are removed.
 */
async function copyStoredFiles(
  storage: Client,
  where: { companyId: string; conversationId: string; ownerId: string },
  rows: readonly StoredRow[]
): Promise<
  | { stored: StoredFile[]; remove: () => Promise<void>; refusal: null }
  | { refusal: Refusal }
> {
  const stored: StoredFile[] = [];
  const bucket = companyStorage(storage).company(where.companyId);
  const remove = async () => {
    if (stored.length === 0) return;
    await bucket.remove(stored.map((f) => f.path));
  };
  const taken = new Set<string>();
  for (const [index, row] of rows.entries()) {
    let name = storageFileName(row.name);
    if (taken.has(name)) name = `${index + 1}-${name}`;
    taken.add(name);
    const path = `${where.companyId}/inbox/${where.conversationId}/${where.ownerId}/${name}`;
    if (
      !row.storagePath ||
      !row.storagePath.startsWith(`${where.companyId}/`) ||
      isUnsafeStoragePath(row.storagePath) ||
      !path.startsWith(`${where.companyId}/`) ||
      isUnsafeStoragePath(path)
    ) {
      await remove();
      return {
        refusal: {
          status: 422,
          message: `Could not copy ${row.name}`,
          field: "attachmentIds"
        }
      };
    }
    const copied = await bucket.copy(row.storagePath, path);
    if (copied.error) {
      await remove();
      return {
        refusal: {
          status: 502,
          message: `Could not copy ${row.name}`,
          field: "attachmentIds"
        }
      };
    }
    stored.push({
      name: row.name,
      contentType: row.contentType,
      size: row.size ?? 0,
      path
    });
  }
  return { stored, remove, refusal: null };
}

/**
 * Read the large files a browser staged (see the upload route) with the service
 * role. Only paths of the exact shape the route mints for this company are read;
 * the 20 MB limit is checked on the real bytes. `remove` deletes the staged
 * objects and is to be called whatever happens next.
 */
async function readStagedUploads(
  storage: Client,
  companyId: string,
  staged: readonly StagedFile[]
): Promise<
  | { files: UploadFile[]; remove: () => Promise<void>; refusal: null }
  | { refusal: Refusal; files: never[]; remove: () => Promise<void> }
> {
  const none = async () => undefined;
  if (staged.length === 0) return { files: [], remove: none, refusal: null };
  const valid = staged.filter((f) => isStagedInboxPath(f.path, companyId));
  const remove = async () => {
    if (valid.length === 0) return;
    await storage.storage
      .from(TEMP_STAGING_BUCKET)
      .remove(valid.map((f) => f.path));
  };
  const fail = (status: number, message: string) => ({
    refusal: { status, message },
    files: [] as never[],
    remove
  });
  if (valid.length !== staged.length) {
    return fail(422, "A staged file does not belong to this company");
  }
  const files: UploadFile[] = [];
  let total = 0;
  for (const file of staged) {
    const downloaded = await storage.storage
      .from(TEMP_STAGING_BUCKET)
      .download(file.path);
    if (downloaded.error || !downloaded.data) {
      return fail(422, `Could not read ${file.name}: upload it again`);
    }
    if (downloaded.data.size > MAX_REPLY_ATTACHMENT_BYTES - total) {
      return fail(422, "The attachments are over 20 MB");
    }
    const data = new Uint8Array(await downloaded.data.arrayBuffer());
    total += data.byteLength;
    if (total > MAX_REPLY_ATTACHMENT_BYTES) {
      return fail(422, "The attachments are over 20 MB");
    }
    files.push({ name: file.name, contentType: file.contentType, data });
  }
  return { files, remove, refusal: null };
}

/** The files of a note, as attachment rows. */
function noteAttachmentRows(
  who: { companyId: string; userId: string },
  noteId: string,
  stored: StoredFile[]
) {
  return stored.map((f) => ({
    companyId: who.companyId,
    noteId,
    name: f.name,
    contentType: f.contentType,
    size: f.size,
    storagePath: f.path,
    createdBy: who.userId
  }));
}

/** An id the database would give a row of this table, taken first because the file path needs it. */
async function newId(db: Db, prefix: "im" | "in" | "ic") {
  const generated = await sql<{
    id: string;
  }>`select id(${sql.lit(prefix)}) as id`.execute(db);
  const id = generated.rows[0]?.id;
  if (!id) throw new Error("The database gave no id");
  return id;
}

/** Thrown inside a transaction to roll it back with a refusal. */
class Rollback extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

export type SendReplyInput = z.output<typeof sendReplyValidator>;

/**
 * Write a reply as a Scheduled outbound message the sender job picks up
 * after the undo window. The files are stored first (the message needs its
 * id for their path), then the message, its attachments and the optional
 * close or close proposal are written in ONE transaction. The caller starts
 * the job after this returns.
 *
 * `storage` is a client that may write the company bucket.
 */
export async function sendReply(
  db: Db,
  storage: Client,
  who: Who & {
    input: SendReplyInput;
    actor: InboxActor;
    settings: InboxCloseSettings;
  }
) {
  const staged = await readStagedUploads(
    storage,
    who.companyId,
    who.input.stagedFiles
  );
  if (staged.refusal) {
    return refuse(staged.refusal.status, staged.refusal.message, "files");
  }
  try {
    return await writeReply(db, storage, {
      ...who,
      input: { ...who.input, files: [...who.input.files, ...staged.files] }
    });
  } finally {
    await staged.remove();
  }
}

async function writeReply(
  db: Db,
  storage: Client,
  who: Who & {
    input: SendReplyInput;
    actor: InboxActor;
    settings: InboxCloseSettings;
  }
) {
  const { input } = who;
  const conv = await db
    .selectFrom("inboxConversation")
    .select([
      "id",
      "channel",
      "assignee",
      "subject",
      "contactPhone",
      "contactExternalId",
      isoText("lastInboundAt").as("lastInboundAt")
    ])
    .where("companyId", "=", who.companyId)
    .where("id", "=", input.conversationId)
    .executeTakeFirst();
  if (!conv) return refuse(404, "Conversation not found");

  const forwarded = await loadForwardable(
    db,
    who.companyId,
    input.conversationId,
    input.attachmentIds
  );
  if (forwarded.refusal) {
    return refuse(
      forwarded.refusal.status,
      forwarded.refusal.message,
      forwarded.refusal.field
    );
  }

  // An email written in the editor: the plain text and the HTML both come from
  // its document, so the two cannot disagree and no client HTML is ever sent.
  const doc = conv.channel === "Email" ? parseEmailDoc(input.bodyDoc) : null;
  const html = doc ? renderEmailHtml(doc) : "";
  const body = doc
    ? TiptapText(doc as never)
        .toString()
        .trim()
    : input.body;

  const problem = checkReply({
    channel: conv.channel,
    variant: input.variant,
    body,
    to: input.to,
    hasTemplate: Boolean(input.template),
    windowOpen: ["open", "person"].includes(
      replyWindow(conv.channel, conv.lastInboundAt, datetime.timestamp())
    ),
    fileSizes: [
      ...input.files.map((f) => f.data.byteLength),
      ...forwarded.rows.map((r) => r.size ?? 0)
    ],
    fileTypes: [
      ...input.files.map((f) => f.contentType),
      ...forwarded.rows.map((r) => r.contentType)
    ],
    proposeNote: input.proposeNote
  });
  if (problem) return refuse(422, problem.message, problem.field);
  if (conv.channel === "WhatsApp" && !conv.contactPhone) {
    return refuse(422, "The conversation has no WhatsApp number to answer");
  }
  const chatContact =
    conv.channel === "WhatsApp" ? conv.contactPhone : conv.contactExternalId;
  if (isChatChannel(conv.channel) && !chatContact) {
    return refuse(422, "The conversation has no contact to answer");
  }
  if (input.variant === "close" && !canClose(who.actor, conv, who.settings)) {
    return refuse(403, "You may not close this conversation", "variant");
  }
  if (
    input.caseId &&
    !(await caseOf(db, who.companyId, input.conversationId, input.caseId))
  ) {
    return refuse(404, "Case not found", "caseId");
  }

  const messageId = await newId(db, "im");

  const storedFiles = await storeFiles(
    storage,
    {
      companyId: who.companyId,
      conversationId: input.conversationId,
      ownerId: messageId
    },
    input.files
  );
  if (storedFiles.refusal) {
    return refuse(
      storedFiles.refusal.status,
      storedFiles.refusal.message,
      storedFiles.refusal.field
    );
  }
  const copies = await copyStoredFiles(
    storage,
    {
      companyId: who.companyId,
      conversationId: input.conversationId,
      // Its own folder: an upload may carry the same name.
      ownerId: `${messageId}/forwarded`
    },
    forwarded.rows
  );
  if (copies.refusal) {
    await storedFiles.remove();
    return refuse(
      copies.refusal.status,
      copies.refusal.message,
      copies.refusal.field
    );
  }
  const stored = [...storedFiles.stored, ...copies.stored];
  const removeStored = async () => {
    await storedFiles.remove();
    await copies.remove();
  };

  const isEmail = conv.channel === "Email";
  const bodyText =
    body || (input.template ? `Template: ${input.template.name}` : null);
  try {
    return await withTransaction(db, async (trx) => {
      const locked = await trx
        .selectFrom("inboxConversation")
        .select("status")
        .where("companyId", "=", who.companyId)
        .where("id", "=", input.conversationId)
        .forUpdate()
        .executeTakeFirst();
      if (!locked)
        throw new Rollback({ status: 404, message: "Conversation not found" });

      const inserted = await trx
        .insertInto("inboxMessage")
        .values({
          id: messageId,
          companyId: who.companyId,
          conversationId: input.conversationId,
          caseId: input.caseId ?? null,
          direction: "Outbound",
          dedupeKey: `reply:${messageId}`,
          sendToken: crypto.randomUUID(),
          toAddresses: isEmail ? input.to : [chatContact as string],
          ccAddresses: isEmail ? input.cc : [],
          bccAddresses: isEmail ? input.bcc : [],
          subject: isEmail
            ? input.subject?.trim() || replySubjectFor(input.mode, conv.subject)
            : null,
          bodyText,
          bodyHtml: html || null,
          template: input.template ? toJson(input.template) : null,
          deliveryStatus: "Scheduled",
          sendAt: sql<string>`now() + make_interval(secs => ${UNDO_WINDOW_SECONDS})`,
          sentBy: who.userId,
          createdBy: who.userId
        })
        .returning(isoText("sendAt").as("sendAt"))
        .executeTakeFirstOrThrow();

      if (stored.length > 0) {
        await trx
          .insertInto("inboxAttachment")
          .values(
            stored.map((f) => ({
              companyId: who.companyId,
              messageId,
              name: f.name,
              contentType: f.contentType,
              size: f.size,
              storagePath: f.path,
              createdBy: who.userId
            }))
          )
          .execute();
      }

      if (input.variant !== "send") {
        const before = await stateBeforeClose(
          trx,
          who.companyId,
          input.conversationId
        );
        const moved =
          input.variant === "close"
            ? await closeConversations(trx, {
                companyId: who.companyId,
                userId: who.userId,
                ids: [input.conversationId],
                actor: who.actor,
                settings: who.settings,
                viaMessageId: messageId,
                before
              })
            : await proposeClose(trx, {
                companyId: who.companyId,
                userId: who.userId,
                conversationId: input.conversationId,
                note: input.proposeNote ?? "",
                viaMessageId: messageId,
                before
              });
        if (moved.error) throw new Rollback(moved.error);
        if (moved.data.moved.length === 0) {
          throw new Rollback({
            status: 409,
            message:
              input.variant === "close"
                ? "The conversation was closed or changed: the reply was not sent"
                : "The conversation was closed or changed: the proposal was not made"
          });
        }
      }
      return ok({ messageId, sendAt: inserted.sendAt });
    });
  } catch (error) {
    await removeStored();
    if (error instanceof Rollback) {
      return refuse(
        error.refusal.status,
        error.refusal.message,
        error.refusal.field
      );
    }
    throw error;
  }
}

/**
 * Forward stored files by email. The sender job picks the channel from the
 * conversation, so a WhatsApp conversation cannot send email: this opens a NEW
 * email conversation on the default email account, with one Scheduled outbound
 * message carrying copies of the files, in one transaction. Each conversation
 * keeps a note with the other's ticket number. The caller starts the
 * `inbox-send` job after this returns.
 */
export async function forwardConversationFiles(
  db: Db,
  storage: Client,
  who: Who & {
    conversationId: string;
    attachmentIds: string[];
    to: string[];
    subject: string;
    body: string;
  }
) {
  const forwarded = await loadForwardable(
    db,
    who.companyId,
    who.conversationId,
    who.attachmentIds
  );
  if (forwarded.refusal) {
    return refuse(
      forwarded.refusal.status,
      forwarded.refusal.message,
      forwarded.refusal.field
    );
  }
  if (forwarded.rows.length === 0) {
    return refuse(422, "Choose a file", "attachmentIds");
  }
  if (!attachmentsFit(forwarded.rows.map((r) => r.size ?? 0))) {
    return refuse(422, "The attachments are over 20 MB", "attachmentIds");
  }
  const account = await db
    .selectFrom("inboxAccount")
    .select("address")
    .where("companyId", "=", who.companyId)
    .where("channel", "=", "Email")
    .where("active", "=", true)
    .where("isDefault", "=", true)
    .executeTakeFirst();
  if (!account) {
    return refuse(422, "There is no default email account to send from");
  }
  const source = await db
    .selectFrom("inboxConversation")
    .select("ticketNumber")
    .where("id", "=", who.conversationId)
    .where("companyId", "=", who.companyId)
    .executeTakeFirst();
  if (!source) return refuse(404, "Conversation not found");

  const conversationId = await newId(db, "ic");
  const messageId = await newId(db, "im");
  const copies = await copyStoredFiles(
    storage,
    { companyId: who.companyId, conversationId, ownerId: messageId },
    forwarded.rows
  );
  if (copies.refusal) {
    return refuse(
      copies.refusal.status,
      copies.refusal.message,
      copies.refusal.field
    );
  }
  const now = datetime.timestamp();
  try {
    return await withTransaction(db, async (trx) => {
      const opened = await trx
        .insertInto("inboxConversation")
        .values({
          id: conversationId,
          companyId: who.companyId,
          channel: "Email",
          account: account.address,
          subject: who.subject,
          status: "Open",
          assignee: who.userId,
          contactEmail: who.to[0],
          lastMessageAt: now,
          createdBy: who.userId
        })
        .returning("ticketNumber")
        .executeTakeFirstOrThrow();
      const inserted = await trx
        .insertInto("inboxMessage")
        .values({
          id: messageId,
          companyId: who.companyId,
          conversationId,
          direction: "Outbound",
          dedupeKey: `reply:${messageId}`,
          sendToken: crypto.randomUUID(),
          toAddresses: who.to,
          ccAddresses: [],
          bccAddresses: [],
          subject: who.subject,
          bodyText: who.body || who.subject,
          deliveryStatus: "Scheduled",
          sendAt: sql<string>`now() + make_interval(secs => ${UNDO_WINDOW_SECONDS})`,
          sentBy: who.userId,
          createdBy: who.userId
        })
        .returning(isoText("sendAt").as("sendAt"))
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("inboxAttachment")
        .values(
          copies.stored.map((f) => ({
            companyId: who.companyId,
            messageId,
            name: f.name,
            contentType: f.contentType,
            size: f.size,
            storagePath: f.path,
            createdBy: who.userId
          }))
        )
        .execute();
      const names = copies.stored.map((f) => f.name).join(", ");
      await trx
        .insertInto("inboxNote")
        .values([
          {
            companyId: who.companyId,
            conversationId: who.conversationId,
            body: `#${opened.ticketNumber} → ${who.to.join(", ")}: ${names}`,
            createdBy: who.userId
          },
          {
            companyId: who.companyId,
            conversationId,
            body: `#${source.ticketNumber}`,
            createdBy: who.userId
          }
        ])
        .execute();
      return ok({
        conversationId,
        messageId,
        ticketNumber: opened.ticketNumber,
        sendAt: inserted.sendAt
      });
    });
  } catch (error) {
    await copies.remove();
    throw error;
  }
}

/**
 * Cancel a reply that has not left. One UPDATE names the Scheduled state, so
 * an undo and the sender's claim never both win; zero rows means it is
 * already on its way and nothing else is touched.
 *
 * When that reply was «Send and close», the same transaction reopens the
 * ticket, but only if the Closed event written by that send is still the last
 * event of the conversation: anything done since (a reopen, a transfer, a new
 * close) leaves the ticket as it is. The conversation row is locked first, so
 * no other status move can slip between the check and the reopen.
 */
export async function undoReply(
  db: Db,
  who: Who & { conversationId: string; messageId: string }
) {
  try {
    return await undoInTransaction(db, who);
  } catch (error) {
    if (error instanceof Rollback) {
      return refuse(
        error.refusal.status,
        error.refusal.message,
        error.refusal.field
      );
    }
    throw error;
  }
}

async function undoInTransaction(
  db: Db,
  who: Who & { conversationId: string; messageId: string }
) {
  return withTransaction(db, async (trx) => {
    const conversation = await trx
      .selectFrom("inboxConversation")
      .select("id")
      .where("id", "=", who.conversationId)
      .where("companyId", "=", who.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!conversation) return refuse(404, "Conversation not found");

    const cancelled = await trx
      .updateTable("inboxMessage")
      .set({
        deliveryStatus: "Cancelled",
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", who.messageId)
      .where("companyId", "=", who.companyId)
      .where("conversationId", "=", who.conversationId)
      .where("direction", "=", "Outbound")
      .where("sentBy", "=", who.userId)
      .where("deliveryStatus", "=", "Scheduled")
      .returning("id")
      .executeTakeFirst();
    if (!cancelled) {
      const seen = await trx
        .selectFrom("inboxMessage")
        .select(["sentBy", "deliveryStatus"])
        .where("id", "=", who.messageId)
        .where("companyId", "=", who.companyId)
        .where("conversationId", "=", who.conversationId)
        .executeTakeFirst();
      if (!seen) return refuse(404, "Reply not found");
      if (seen.sentBy !== who.userId) {
        return refuse(403, "Only the sender can undo a reply");
      }
      return refuse(409, "The reply was already sent");
    }

    const last = await trx
      .selectFrom("inboxEvent")
      .select(["id", "type", "data"])
      .where("companyId", "=", who.companyId)
      .where("conversationId", "=", who.conversationId)
      .orderBy("createdAt", "desc")
      .orderBy("id", "desc")
      .limit(1)
      .executeTakeFirst();
    const data = eventData(last?.data);
    if (!last || data.viaMessageId !== who.messageId) {
      return ok({ id: cancelled.id, reopened: false });
    }
    if (last.type === "CloseProposed") {
      const withdrawn = await returnClose(trx, {
        companyId: who.companyId,
        userId: who.userId,
        conversationId: who.conversationId
      });
      if (withdrawn.error) throw new Rollback(withdrawn.error);
      if (withdrawn.data.moved.length > 0) {
        await restoreBeforeClose(trx, who, data.before, ["Team", "Ready"]);
      }
      return ok({ id: cancelled.id, reopened: false });
    }
    if (last.type !== "Closed") {
      return ok({ id: cancelled.id, reopened: false });
    }

    const reopened = await reopenConversation(trx, {
      companyId: who.companyId,
      userId: who.userId,
      conversationId: who.conversationId,
      undoOfMessageId: who.messageId
    });
    if (reopened.error) throw new Rollback(reopened.error);
    if (reopened.data.moved.length > 0) {
      await restoreBeforeClose(trx, who, data.before, ["Closed"]);
    }
    return ok({
      id: cancelled.id,
      reopened: reopened.data.moved.length > 0
    });
  });
}

/**
 * What closing a ticket takes away through the database triggers: its response
 * clock, its close proposal and the status of its open cases.
 */
type BeforeClose = {
  waitingSince: string | null;
  responseDueAt: string | null;
  closeProposedAt: string | null;
  closeProposedBy: string | null;
  closeProposedNote: string | null;
  cases: Array<{
    id: string;
    status: "Team" | "Waiting" | "Ready";
    reviewAt: string | null;
    closeNote: string | null;
  }>;
};

/** Read under the conversation lock the caller holds. */
async function stateBeforeClose(
  trx: Db,
  companyId: string,
  conversationId: string
): Promise<BeforeClose> {
  const conversation = await trx
    .selectFrom("inboxConversation")
    .select([
      isoText("waitingSince").as("waitingSince"),
      isoText("responseDueAt").as("responseDueAt"),
      isoText("closeProposedAt").as("closeProposedAt"),
      "closeProposedBy",
      "closeProposedNote"
    ])
    .where("companyId", "=", companyId)
    .where("id", "=", conversationId)
    .executeTakeFirstOrThrow();
  const cases = await trx
    .selectFrom("inboxCase")
    .select(["id", "status", isoText("reviewAt").as("reviewAt"), "closeNote"])
    .where("companyId", "=", companyId)
    .where("conversationId", "=", conversationId)
    .where("status", "in", ["Team", "Waiting", "Ready"])
    .execute();
  return { ...conversation, cases: cases as BeforeClose["cases"] };
}

/** Gives a ticket its undo reopened back what the close took; a case changed since is left alone. */
async function restoreBeforeClose(
  trx: Db,
  who: Who & { conversationId: string },
  raw: unknown,
  /** The status the move being undone left the cases in. */
  from: ReadonlyArray<"Team" | "Ready" | "Closed">
) {
  if (!raw || typeof raw !== "object") return;
  const before = raw as BeforeClose;
  await trx
    .updateTable("inboxConversation")
    .set({
      waitingSince: before.waitingSince,
      responseDueAt: before.responseDueAt,
      closeProposedAt: before.closeProposedAt,
      closeProposedBy: before.closeProposedBy,
      closeProposedNote: before.closeProposedNote
    })
    .where("companyId", "=", who.companyId)
    .where("id", "=", who.conversationId)
    .where("status", "=", "Open")
    .execute();
  if (before.cases.length === 0) return;
  const values = sql.join(
    before.cases.map(
      (c) =>
        sql`(${c.id}::text, ${c.status}::text, ${c.reviewAt}::timestamptz, ${c.closeNote ?? null}::text)`
    )
  );
  await sql`
    UPDATE "inboxCase" AS k
    SET "status" = v."status"::"inboxCaseStatus", "reviewAt" = v."reviewAt",
        "closeNote" = v."closeNote",
        "closedAt" = NULL, "closedBy" = NULL,
        "updatedBy" = ${who.userId}, "updatedAt" = now()
    FROM (VALUES ${values}) AS v("id", "status", "reviewAt", "closeNote")
    WHERE k."id" = v."id" AND k."companyId" = ${who.companyId}
      AND k."conversationId" = ${who.conversationId} AND k."status" IN (${sql.join(from.map((status) => sql.lit(status)))})
  `.execute(trx);
}

/** An event's JSON as an object, whether the driver parsed it or not. */
function eventData(data: unknown): Record<string, unknown> {
  if (typeof data === "string") {
    try {
      return eventData(JSON.parse(data));
    } catch {
      return {};
    }
  }
  return data && typeof data === "object"
    ? (data as Record<string, unknown>)
    : {};
}

/**
 * Delete an internal note: only its author may. The thread keeps its line (who
 * deleted it and when) without its text; its stored files are removed.
 */
export async function deleteNote(
  db: Db,
  storage: Client,
  who: Who & { conversationId: string; noteId: string }
) {
  const files = await db
    .selectFrom("inboxAttachment")
    .select("storagePath")
    .where("noteId", "=", who.noteId)
    .where("companyId", "=", who.companyId)
    .execute();
  const deleted = await db
    .updateTable("inboxNote")
    .set({ deletedAt: datetime.timestamp(), deletedBy: who.userId })
    .where("id", "=", who.noteId)
    .where("companyId", "=", who.companyId)
    .where("conversationId", "=", who.conversationId)
    .where("createdBy", "=", who.userId)
    .where("deletedAt", "is", null)
    .returning("id")
    .executeTakeFirst();
  if (deleted) {
    const paths = files.flatMap((f) =>
      f.storagePath &&
      f.storagePath.startsWith(`${who.companyId}/`) &&
      !isUnsafeStoragePath(f.storagePath)
        ? [f.storagePath]
        : []
    );
    if (paths.length > 0) {
      const cleaned = await companyStorage(storage)
        .company(who.companyId)
        .remove(paths);
      if (cleaned.error) {
        noticeLogger.warning("The files of a deleted note were not removed", {
          companyId: who.companyId,
          noteId: who.noteId,
          error: cleaned.error
        });
      }
    }
    return ok({ id: deleted.id });
  }
  const seen = await db
    .selectFrom("inboxNote")
    .select("id")
    .where("id", "=", who.noteId)
    .where("companyId", "=", who.companyId)
    .executeTakeFirst();
  return seen
    ? refuse(403, "Only the author can delete a note")
    : refuse(404, "Note not found");
}

/** Forget the caller's read mark: the conversation shows as unread again. */
export async function markUnread(
  db: Db,
  who: Who & { conversationId: string }
) {
  await db
    .deleteFrom("inboxRead")
    .where("conversationId", "=", who.conversationId)
    .where("userId", "=", who.userId)
    .where("companyId", "=", who.companyId)
    .execute();
  return ok({ conversationId: who.conversationId });
}

const MAX_INLINE_IMAGE_BYTES = 1_500_000;
const MAX_INLINE_IMAGES = 12;
const MAX_INLINE_TOTAL_BYTES = 5_000_000;

/**
 * The HTML of a message for the sandboxed frame. Images the mail embeds by
 * Content-ID become data URIs (the frame may load nothing else); the rest of
 * the mail's remote images stay blocked by the frame's policy.
 */
export async function getMessageHtml(
  client: Client,
  storage: Client,
  companyId: string,
  conversationId: string,
  messageId: string
) {
  const message = await client
    .from("inboxMessage")
    .select("id, bodyHtml, bodyText")
    .eq("companyId", companyId)
    .eq("conversationId", conversationId)
    .eq("id", messageId)
    .maybeSingle();
  if (message.error) return message;
  if (!message.data) return { data: null, error: null };
  let html = message.data.bodyHtml;
  if (html && /cid:/i.test(html)) {
    const inline = await client
      .from("inboxAttachment")
      .select("contentId, contentType, size, storagePath")
      .eq("companyId", companyId)
      .eq("messageId", messageId)
      .not("contentId", "is", null)
      .not("storagePath", "is", null)
      .limit(MAX_INLINE_IMAGES);
    if (inline.error) return inline;
    let inlined = 0;
    for (const image of inline.data ?? []) {
      if (
        inlined + (image.size ?? 0) > MAX_INLINE_TOTAL_BYTES ||
        !image.contentId ||
        !image.storagePath ||
        !image.storagePath.startsWith(`${companyId}/`) ||
        isUnsafeStoragePath(image.storagePath) ||
        !image.contentType?.startsWith("image/") ||
        (image.size ?? 0) > MAX_INLINE_IMAGE_BYTES
      ) {
        continue;
      }
      const file = await companyStorage(storage)
        .company(companyId)
        .download(image.storagePath);
      if (file.error || !file.data) continue;
      const bytes = Buffer.from(await file.data.arrayBuffer());
      if (inlined + bytes.length > MAX_INLINE_TOTAL_BYTES) continue;
      inlined += bytes.length;
      const base64 = bytes.toString("base64");
      const cid = image.contentId.replace(/^<|>$/g, "");
      html = html
        .split(`cid:${cid}`)
        .join(`data:${image.contentType};base64,${base64}`);
    }
  }
  return {
    data: { html, text: message.data.bodyText },
    error: null
  };
}

/** A short-lived link to an attachment of the conversation. */
export async function getAttachmentUrl(
  client: Client,
  storage: Client,
  companyId: string,
  conversationId: string,
  attachmentId: string
) {
  const attachment = await client
    .from("inboxAttachment")
    .select("id, name, contentType, storagePath, messageId, noteId")
    .eq("companyId", companyId)
    .eq("id", attachmentId)
    .maybeSingle();
  if (attachment.error) return attachment;
  const row = attachment.data;
  if (
    !row?.storagePath ||
    !row.storagePath.startsWith(`${companyId}/`) ||
    isUnsafeStoragePath(row.storagePath)
  ) {
    return { data: null, error: null };
  }
  const owner = row.messageId
    ? await client
        .from("inboxMessage")
        .select("id")
        .eq("companyId", companyId)
        .eq("conversationId", conversationId)
        .eq("id", row.messageId)
        .maybeSingle()
    : await client
        .from("inboxNote")
        .select("id")
        .eq("companyId", companyId)
        .eq("conversationId", conversationId)
        .eq("id", row.noteId ?? "")
        .is("deletedAt", null)
        .maybeSingle();
  if (owner.error) return owner;
  if (!owner.data) return { data: null, error: null };
  const signed = await companyStorage(storage)
    .company(companyId)
    .createSignedUrl(row.storagePath, 300);
  if (signed.error || !signed.data) {
    return { data: null, error: signed.error };
  }
  return {
    data: {
      url: signed.data.signedUrl,
      name: row.name,
      contentType: row.contentType
    },
    error: null
  };
}

/**
 * `unwrap`, except that a refusal of this module's service (`{ status, message }`)
 * keeps its words and its category: left to `unwrap` it would reach the caller as
 * a generic internal error.
 */
export const unwrapResult = ((ctx: ServiceContext, result: unknown) => {
  const error = (result as { error?: unknown } | null)?.error as
    | { status?: unknown; message?: unknown; code?: unknown }
    | null
    | undefined;
  if (
    error &&
    typeof error.status === "number" &&
    typeof error.message === "string" &&
    error.code === undefined
  ) {
    return serverFnRefusal(ctx, {
      status: error.status,
      message: error.message
    });
  }
  return unwrapEnvelope(ctx, result as never);
}) as typeof unwrapEnvelope;

/**
 * What the page needs of the caller that a gate cannot say: whether an
 * authorizer set the follow-up day, and the caller's level on inbox.direction.
 */
export async function getViewerRights(
  db: Db,
  ctx: ServiceContext,
  conversationId: string
) {
  const seen = await db
    .selectFrom("inboxConversation")
    .select("followUpSetBy")
    .where("companyId", "=", ctx.company.id)
    .where("id", "=", conversationId)
    .executeTakeFirst();
  if (!seen) return refuse(404, "Conversation not found");
  const followUpSetByAuthorizer = seen.followUpSetBy
    ? await authorizerLookup(ctx.company.id)(seen.followUpSetBy)
    : false;
  const actor = actorOf(ctx);
  return ok({
    followUpSetByAuthorizer,
    direction: actor.direction,
    /** Whether this deployment has a model to draft replies with. */
    canDraft: Boolean(getEnv("INBOX_AI_MODEL")?.trim()),
    canWrite: ctx.can({ "inbox.conversations": "Edit" })
  });
}

const noticeLogger = getLogger("erp", "inbox");

/**
 * Queue the notice of a ticket write, after its commit. A notice is never
 * worth failing the write: a failed queue is logged and dropped.
 */
export async function notifyMoved(
  ctx: { company: { id: string }; auditUserId: string },
  kind: "assigned" | "closeProposed",
  conversationIds: readonly string[]
) {
  if (conversationIds.length === 0) return;
  try {
    await batchTrigger(
      "inbox-notify",
      conversationIds.map((conversationId) => ({
        payload: {
          companyId: ctx.company.id,
          conversationId,
          kind,
          actorId: ctx.auditUserId
        }
      }))
    );
  } catch (error) {
    noticeLogger.error("Could not queue an inbox notice", { kind, error });
  }
}

// ---------------------------------------------------------------------------
// Reports: history, response times, AI accuracy, assignment rules
// ---------------------------------------------------------------------------

/** A report reads at most this many conversations or cases; past it the screen says it is partial. */
const REPORT_ROW_CAP = 5000;

/** Epoch milliseconds of a timestamptz column, as a number (no JS Date on the way). */
const epochMs = (column: string) =>
  sql<number>`floor(extract(epoch from ${sql.ref(column)}) * 1000)::float8`;

export type HistoryRow = {
  caseId: string;
  conversationId: string;
  ticketNumber: number | null;
  state: HistoryState;
  customer: string;
  title: string | null;
  caseTypeId: string | null;
  discardReason: string | null;
  /** The conversation a merged case went into, when it still exists. */
  destinationConversationId: string | null;
  destinationTitle: string | null;
  owner: string | null;
  /** Who ended it: a user id, "system", or null when no record says. */
  endedBy: string | null;
  endedAt: string | null;
};

/**
 * Closed, discarded and merged cases, newest ending first, with the filters of
 * the screen. The ending is read from the newest closing, discarding or
 * merging event of the case (one lateral join, not a query per row); a case
 * with none falls back to its own close columns.
 */
export async function listHistory(
  db: Db,
  companyId: string,
  filters: HistoryFilters
): Promise<Out<{ rows: HistoryRow[]; count: number }>> {
  const tz = await getCompanyTimeZone(db, companyId);
  const search = parseSearch(filters.q);

  const base = () => {
    let query = db
      .selectFrom("inboxCase")
      .innerJoin("inboxConversation", (join) =>
        join
          .onRef("inboxConversation.id", "=", "inboxCase.conversationId")
          .onRef("inboxConversation.companyId", "=", "inboxCase.companyId")
      )
      .leftJoin("customer", (join) =>
        join
          .onRef("customer.id", "=", "inboxConversation.customerId")
          .onRef("customer.companyId", "=", "inboxConversation.companyId")
      )
      .leftJoin("inboxCase as destination", (join) =>
        join
          .onRef("destination.id", "=", "inboxCase.mergedIntoId")
          .onRef("destination.companyId", "=", "inboxCase.companyId")
      )
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom("inboxEvent")
            .select(["inboxEvent.createdBy", "inboxEvent.createdAt"])
            .whereRef("inboxEvent.caseId", "=", "inboxCase.id")
            .whereRef("inboxEvent.companyId", "=", "inboxCase.companyId")
            .where(
              sql<boolean>`("inboxEvent"."type" IN ('CaseDiscarded', 'CaseMerged')
                OR ("inboxEvent"."type" = 'CaseStatus' AND "inboxEvent"."data" ->> 'to' = 'Closed'))`
            )
            .orderBy("inboxEvent.createdAt", "desc")
            .limit(1)
            .as("ending"),
        (join) => join.onTrue()
      )
      .where("inboxCase.companyId", "=", companyId)
      .where("inboxCase.status", "in", ["Closed", "Discarded"]);
    if (filters.state === "Closed") {
      query = query.where("inboxCase.status", "=", "Closed");
    } else if (filters.state === "Discarded") {
      query = query
        .where("inboxCase.status", "=", "Discarded")
        .where("inboxCase.mergedIntoId", "is", null);
    } else if (filters.state === "Merged") {
      query = query
        .where("inboxCase.status", "=", "Discarded")
        .where("inboxCase.mergedIntoId", "is not", null);
    }
    if (filters.caseTypeId) {
      query = query.where("inboxCase.caseTypeId", "=", filters.caseTypeId);
    }
    if (filters.owner) {
      query = query.where("inboxConversation.assignee", "=", filters.owner);
    }
    // The day the case ended, in the company's zone, both ends included.
    const endedDay = sql<string>`(coalesce("ending"."createdAt", "inboxCase"."closedAt", "inboxCase"."updatedAt", "inboxCase"."createdAt") AT TIME ZONE ${tz})::date`;
    if (filters.from) {
      query = query.where(sql<boolean>`${endedDay} >= ${filters.from}::date`);
    }
    if (filters.to) {
      query = query.where(sql<boolean>`${endedDay} <= ${filters.to}::date`);
    }
    if (search?.by === "ticket") {
      query = query.where(
        "inboxConversation.ticketNumber",
        "=",
        search.ticketNumber
      );
    } else if (search?.by === "text") {
      const pattern = likePattern(foldAccents(search.text));
      query = query.where((eb) =>
        eb.or([
          contains("inboxCase.title", pattern),
          contains("inboxConversation.subject", pattern),
          contains("inboxConversation.contactName", pattern),
          contains("inboxConversation.contactEmail", pattern),
          contains("inboxConversation.contactPhone", pattern),
          contains("inboxConversation.contactExternalId", pattern),
          contains("customer.name", pattern)
        ])
      );
    }
    return query;
  };

  const [total, page] = await Promise.all([
    base()
      .select(sql<number>`count(*)::int`.as("total"))
      .executeTakeFirstOrThrow(),
    base()
      .select([
        "inboxCase.id as caseId",
        "inboxCase.conversationId",
        "inboxCase.status",
        "inboxCase.title",
        "inboxCase.caseTypeId",
        "inboxCase.discardReason",
        "inboxCase.mergedIntoId",
        "inboxCase.closedBy",
        "destination.title as destinationTitle",
        "destination.conversationId as destinationConversationId",
        "inboxConversation.ticketNumber",
        "inboxConversation.assignee",
        "inboxConversation.contactName",
        "inboxConversation.contactEmail",
        "inboxConversation.contactPhone",
        "inboxConversation.contactExternalId",
        "customer.name as customerName",
        "ending.createdBy as endingBy",
        sql<
          string | null
        >`coalesce("ending"."createdAt", "inboxCase"."closedAt", "inboxCase"."updatedAt")`.as(
          "endedAt"
        )
      ])
      .orderBy(sql`"endedAt" DESC NULLS LAST`)
      .orderBy("inboxCase.id")
      .limit(LIST_PAGE_SIZE)
      .offset(filters.page * LIST_PAGE_SIZE)
      .execute()
  ]);

  const rows: HistoryRow[] = page.flatMap((row) => {
    const state = historyStateOf(row.status, row.mergedIntoId);
    if (!state) return [];
    return [
      {
        caseId: row.caseId,
        conversationId: row.conversationId,
        ticketNumber: row.ticketNumber,
        state,
        customer:
          row.customerName ||
          row.contactName ||
          row.contactEmail ||
          row.contactPhone ||
          row.contactExternalId ||
          "",
        title: row.title,
        caseTypeId: row.caseTypeId,
        discardReason: row.discardReason,
        destinationConversationId: row.destinationConversationId,
        destinationTitle: row.destinationTitle,
        owner: row.assignee,
        endedBy: row.endingBy ?? row.closedBy,
        endedAt: wireTimestamp(row.endedAt)
      }
    ];
  });
  return ok({ rows, count: Number(total.total) });
}

export type TimingPeriod = "today" | "7" | "30";

/** The start of a reporting period as SQL: this company day's midnight, or N days back. */
function periodStart(period: TimingPeriod, tz: string) {
  return period === "today"
    ? sql`(date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz})`
    : sql`(now() - make_interval(days => ${Number(period)}))`;
}

async function businessRulesOf(
  db: Db,
  companyId: string,
  timeZone: string
): Promise<BusinessRules> {
  const [settings, holidays] = await Promise.all([
    db
      .selectFrom("inboxSettings")
      .select([
        sql<string>`"businessHoursStart"::text`.as("start"),
        sql<string>`"businessHoursEnd"::text`.as("end"),
        "businessDays"
      ])
      .where("companyId", "=", companyId)
      .executeTakeFirst(),
    db
      .selectFrom("inboxHoliday")
      .select(sql<string>`to_char("date", 'YYYY-MM-DD')`.as("day"))
      .where("companyId", "=", companyId)
      .execute()
  ]);
  return {
    start: (settings?.start ?? DEFAULT_SETTINGS.businessHoursStart).slice(0, 5),
    end: (settings?.end ?? DEFAULT_SETTINGS.businessHoursEnd).slice(0, 5),
    days: settings?.businessDays ?? DEFAULT_SETTINGS.businessDays,
    holidays: new Set(holidays.map((h) => h.day)),
    timeZone
  };
}

/**
 * First-response and close times of the email and chat conversations
 * created in the period: overall, per channel and per owner. The first
 * response counts only a person's reply (`sentBy` set, not the agent's) and is
 * measured in the company's business hours; the close time is plain elapsed time.
 */
export async function responseTimesReport(
  db: Db,
  companyId: string,
  period: TimingPeriod
) {
  const tz = await getCompanyTimeZone(db, companyId);
  const start = periodStart(period, tz);
  const scoped = () =>
    db
      .selectFrom("inboxConversation")
      .where("inboxConversation.companyId", "=", companyId)
      .where("inboxConversation.channel", "in", ["Email", ...CHAT_CHANNELS])
      .where(sql<boolean>`"inboxConversation"."createdAt" >= ${start}`)
      .orderBy("inboxConversation.createdAt", "desc")
      .orderBy("inboxConversation.id")
      .limit(REPORT_ROW_CAP + 1);

  const [rules, nowRow, found, messages] = await Promise.all([
    businessRulesOf(db, companyId, tz),
    sql<{
      nowMs: number;
    }>`select floor(extract(epoch from now()) * 1000)::float8 as "nowMs"`.execute(
      db
    ),
    scoped()
      .select([
        "inboxConversation.id",
        "inboxConversation.channel",
        "inboxConversation.assignee",
        "inboxConversation.surveyScore",
        epochMs("inboxConversation.createdAt").as("createdMs"),
        sql<number | null>`CASE WHEN "inboxConversation"."status" = 'Closed'
          THEN floor(extract(epoch from "inboxConversation"."closedAt") * 1000)::float8 END`.as(
          "closedMs"
        )
      ])
      .execute(),
    db
      .selectFrom("inboxMessage")
      .select([
        "inboxMessage.conversationId",
        "inboxMessage.direction",
        "inboxMessage.sentBy",
        "inboxMessage.byAgent",
        sql<string | null>`"inboxMessage"."deliveryStatus"::text`.as(
          "deliveryStatus"
        ),
        epochMs("inboxMessage.receivedAt").as("atMs")
      ])
      .where("inboxMessage.companyId", "=", companyId)
      .where(
        "inboxMessage.conversationId",
        "in",
        scoped().select("inboxConversation.id")
      )
      .execute()
  ]);
  const nowMs = Number(nowRow.rows[0]?.nowMs ?? 0);
  const truncated = found.length > REPORT_ROW_CAP;
  const conversations: TimingConversation[] = found
    .slice(0, REPORT_ROW_CAP)
    .map((c) => ({
      id: c.id,
      channel: c.channel,
      assignee: c.assignee,
      createdMs: Number(c.createdMs),
      closedMs: c.closedMs === null ? null : Number(c.closedMs)
    }));
  const wire: TimingMessage[] = messages.map((m) => ({
    conversationId: m.conversationId,
    direction: m.direction,
    atMs: Number(m.atMs),
    sentBy: m.sentBy,
    byAgent: m.byAgent,
    deliveryStatus: m.deliveryStatus
  }));
  const metrics = (list: TimingConversation[]) =>
    calculateResponseTimes(list, wire, nowMs, rules);
  const assignees = [...new Set(conversations.map((c) => c.assignee))];
  return ok({
    period,
    truncated,
    businessHours: {
      start: rules.start,
      end: rules.end,
      days: [...rules.days]
    },
    overall: metrics(conversations),
    survey: countSurvey(
      found.slice(0, REPORT_ROW_CAP).map((c) => c.surveyScore)
    ),
    byChannel: (["Email", ...CHAT_CHANNELS] as const).map((channel) => ({
      channel,
      metrics: metrics(conversations.filter((c) => c.channel === channel))
    })),
    byPerson: assignees.map((assignee) => ({
      assignee,
      metrics: metrics(conversations.filter((c) => c.assignee === assignee))
    }))
  });
}

/**
 * The AI's case type against the type a person confirmed, for the cases the
 * classifier opened in the last `days` days. The type the AI chose is the one
 * on the case before a person's first change of it (the earliest CaseType
 * event by a person, one lateral join).
 */
export async function aiAccuracyReport(
  db: Db,
  companyId: string,
  days: 7 | 30
) {
  const [found, types] = await Promise.all([
    db
      .selectFrom("inboxCase")
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom("inboxEvent")
            .select([
              "inboxEvent.id as changeId",
              sql<string | null>`"inboxEvent"."data" ->> 'from'`.as(
                "changedFrom"
              )
            ])
            .whereRef("inboxEvent.caseId", "=", "inboxCase.id")
            .whereRef("inboxEvent.companyId", "=", "inboxCase.companyId")
            .where("inboxEvent.type", "=", "CaseType")
            .where("inboxEvent.createdBy", "<>", "system")
            .orderBy("inboxEvent.createdAt", "asc")
            .orderBy("inboxEvent.id")
            .limit(1)
            .as("change"),
        (join) => join.onTrue()
      )
      .select([
        "inboxCase.caseTypeId",
        "inboxCase.typeConfirmedBy",
        "inboxCase.status",
        "change.changeId",
        "change.changedFrom"
      ])
      .where("inboxCase.companyId", "=", companyId)
      .where("inboxCase.origin", "=", "Classifier")
      .where(
        sql<boolean>`"inboxCase"."createdAt" >= now() - make_interval(days => ${days})`
      )
      .orderBy("inboxCase.createdAt", "desc")
      .orderBy("inboxCase.id")
      .limit(REPORT_ROW_CAP + 1)
      .execute(),
    db
      .selectFrom("inboxCaseType")
      .select(["id", "name"])
      .where("companyId", "=", companyId)
      .execute()
  ]);
  const cases: AccuracyCase[] = found.slice(0, REPORT_ROW_CAP).map((c) => ({
    caseTypeId: c.caseTypeId,
    typeBeforePerson: c.changeId === null ? undefined : c.changedFrom,
    confirmedBy: c.typeConfirmedBy,
    discarded: c.status === "Discarded"
  }));
  return ok({
    days,
    truncated: found.length > REPORT_ROW_CAP,
    caseTypes: types,
    ...calculateAccuracy(cases)
  });
}

export type AssignmentRule = {
  caseTypeId: string;
  name: string;
  active: boolean;
  assignee: string | null;
  /** Cases of this type opened in the last 30 days. */
  cases30: number;
};

/** Every case type with its default owner and its volume, and the company's fallback owner. */
export async function listAssignmentRules(db: Db, companyId: string) {
  const [types, counts, settings] = await Promise.all([
    db
      .selectFrom("inboxCaseType")
      .select(["id", "name", "active", "defaultAssignee"])
      .where("companyId", "=", companyId)
      .orderBy("name")
      .execute(),
    db
      .selectFrom("inboxCase")
      .select(["caseTypeId", sql<number>`count(*)::int`.as("total")])
      .where("companyId", "=", companyId)
      .where("caseTypeId", "is not", null)
      .where(sql<boolean>`"createdAt" >= now() - make_interval(days => 30)`)
      .groupBy("caseTypeId")
      .execute(),
    db
      .selectFrom("inboxSettings")
      .select("defaultAssignee")
      .where("companyId", "=", companyId)
      .executeTakeFirst()
  ]);
  const volume = new Map(counts.map((c) => [c.caseTypeId, Number(c.total)]));
  const rules: AssignmentRule[] = types.map((t) => ({
    caseTypeId: t.id,
    name: t.name,
    active: t.active,
    assignee: t.defaultAssignee,
    cases30: volume.get(t.id) ?? 0
  }));
  return ok({ rules, fallbackAssignee: settings?.defaultAssignee ?? null });
}

/**
 * Set the default owner of several case types in one statement. Every owner
 * must be an active employee and every case type the company's; the rule
 * applies to new conversations only (trigger `inboxCase_route`), never to one
 * somebody already owns. Answers how many rows the statement changed.
 */
export async function saveAssignmentRules(
  db: Db,
  who: Who & {
    changes: { caseTypeId: string; assignee: string | null }[];
    isAuthorizer?: IsAuthorizer;
  }
) {
  const typeIds = who.changes.map((c) => c.caseTypeId);
  const assignees = [
    ...new Set(who.changes.flatMap((c) => (c.assignee ? [c.assignee] : [])))
  ];
  const [known, employees] = await Promise.all([
    db
      .selectFrom("inboxCaseType")
      .select("id")
      .where("companyId", "=", who.companyId)
      .where("id", "in", typeIds)
      .execute(),
    assignees.length === 0
      ? Promise.resolve([] as { id: string }[])
      : db
          .selectFrom("employee")
          .select("id")
          .where("companyId", "=", who.companyId)
          .where("active", "=", true)
          .where("id", "in", assignees)
          .execute()
  ]);
  if (known.length !== typeIds.length) {
    return refuse(404, "A case type was not found; reload the page");
  }
  if (employees.length !== assignees.length) {
    return refuse(422, "Pick an active employee of the company", "assignee");
  }
  const bad = await refuseAuthorizerOwner(
    db,
    who.companyId,
    assignees,
    who.isAuthorizer,
    "assignee"
  );
  if (bad) return bad;
  const values = sql.join(
    who.changes.map((c) => sql`(${c.caseTypeId}::text, ${c.assignee}::text)`)
  );
  const updated = await sql<{ id: string }>`
    UPDATE "inboxCaseType" AS t
    SET "defaultAssignee" = v."assignee",
        "updatedBy" = ${who.userId},
        "updatedAt" = now()
    FROM (VALUES ${values}) AS v("id", "assignee")
    WHERE t."id" = v."id" AND t."companyId" = ${who.companyId}
    RETURNING t."id"
  `.execute(db);
  return ok({ saved: updated.rows.length });
}

// The chat agent

export async function listAgentProfiles(client: Client, companyId: string) {
  return client
    .from("inboxAgentProfile")
    .select("*")
    .eq("companyId", companyId);
}

export async function listKnowledge(client: Client, companyId: string) {
  return client
    .from("inboxKnowledge")
    .select("*")
    .eq("companyId", companyId)
    .order("title", { ascending: true });
}

async function isChatAccount(
  db: Db,
  companyId: string,
  accountId: string
): Promise<boolean> {
  const account = await db
    .selectFrom("inboxAccount")
    .select("id")
    .where("id", "=", accountId)
    .where("companyId", "=", companyId)
    .where("channel", "in", [...CHAT_CHANNELS])
    .executeTakeFirst();
  return !!account;
}

export async function listAgentOptions(client: Client, companyId: string) {
  return client
    .from("inboxAgentOption")
    .select("*")
    .eq("companyId", companyId)
    .order("sortOrder", { ascending: true })
    .order("id", { ascending: true });
}

/** One option of the menu the agent offers on an account. */
export async function saveAgentOption(
  db: Db,
  who: Who & {
    values: {
      id?: string;
      accountId: string;
      title: string;
      description: string;
      answer: string;
      url?: string | null;
      instructions: string;
      isQuickReply: boolean;
      isFileReply?: boolean;
      sortOrder: number;
      active: boolean;
    };
  }
) {
  const { id, accountId, ...rest } = who.values;
  const values = { ...rest, url: rest.url ?? null };
  if (!(await isChatAccount(db, who.companyId, accountId)))
    return refuse(422, "Chat account not found", "accountId");
  if (id) {
    const updated = await db
      .updateTable("inboxAgentOption")
      .set({
        ...values,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", id)
      .where("companyId", "=", who.companyId)
      .where("accountId", "=", accountId)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(404, "Option not found");
    return ok({ id });
  }
  const created = await db
    .insertInto("inboxAgentOption")
    .values({
      ...values,
      accountId,
      companyId: who.companyId,
      createdBy: who.userId
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  return ok({ id: created.id });
}

export async function deleteAgentOption(db: Db, who: Who & { id: string }) {
  const removed = await db
    .deleteFrom("inboxAgentOption")
    .where("id", "=", who.id)
    .where("companyId", "=", who.companyId)
    .returning("id")
    .execute();
  if (removed.length === 0) return refuse(404, "Option not found");
  return ok({ id: who.id });
}

/** What the agent says on one chat account; one profile per account. */
export async function saveAgentProfile(
  db: Db,
  who: Who & {
    values: {
      accountId: string;
      instructions: string;
      consentMessage: string;
      handoffMessage: string;
      outOfHoursMessage: string;
      resumeMessage: string;
      fallbackMessage: string;
      errorMessage: string;
      optOutMessage: string;
      canHandOff: boolean;
      handoffAssignee?: string | null;
      confirmHandoffMessage: string;
      menuMessage: string;
      menuLabel: string;
      nextStepMessage: string;
      linkFollowUpMessage: string;
      surveyMessage: string;
      fileMessage: string;
    };
  }
) {
  const { accountId, ...rest } = who.values;
  const values = { ...rest, handoffAssignee: rest.handoffAssignee ?? null };
  const bad = await refuseUnlessEmployee(
    db,
    who.companyId,
    values.handoffAssignee,
    "handoffAssignee"
  );
  if (bad) return bad;
  if (!(await isChatAccount(db, who.companyId, accountId)))
    return refuse(422, "Chat account not found", "accountId");
  const saved = await db
    .insertInto("inboxAgentProfile")
    .values({
      ...values,
      accountId,
      companyId: who.companyId,
      createdBy: who.userId
    })
    .onConflict((oc) =>
      oc.columns(["companyId", "accountId"]).doUpdateSet({
        ...values,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
    )
    .returning("id")
    .executeTakeFirstOrThrow();
  return ok({ id: saved.id });
}

export async function saveKnowledge(
  db: Db,
  who: Who & {
    values: {
      id?: string;
      title: string;
      body: string;
      source?: string | null;
      active: boolean;
    };
  }
) {
  const { id, ...rest } = who.values;
  const values = { ...rest, source: rest.source ?? null };
  if (id) {
    const updated = await db
      .updateTable("inboxKnowledge")
      .set({
        ...values,
        updatedBy: who.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", id)
      .where("companyId", "=", who.companyId)
      .returning("id")
      .execute();
    if (updated.length === 0) return refuse(404, "Answer not found");
    return ok({ id });
  }
  const created = await db
    .insertInto("inboxKnowledge")
    .values({ ...values, companyId: who.companyId, createdBy: who.userId })
    .returning("id")
    .executeTakeFirstOrThrow();
  return ok({ id: created.id });
}

export async function deleteKnowledge(db: Db, who: Who & { id: string }) {
  const removed = await db
    .deleteFrom("inboxKnowledge")
    .where("id", "=", who.id)
    .where("companyId", "=", who.companyId)
    .returning("id")
    .execute();
  if (removed.length === 0) return refuse(404, "Answer not found");
  return ok({ id: who.id });
}

/** Records a provider bounce or complaint against an outbound email message. */
export async function recordEmailDeliveryFailure(
  client: Client,
  companyId: string,
  emailId: string,
  reason: string
) {
  return client
    .from("inboxMessage")
    .update({
      deliveryStatus: "Failed",
      deliveryError: reason.slice(0, 1000)
    })
    .eq("companyId", companyId)
    .eq("externalId", emailId)
    .eq("direction", "Outbound")
    .in("deliveryStatus", ["Sending", "Sent"])
    .select("id");
}
