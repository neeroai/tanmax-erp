// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The chat agent's job: one turn per customer message. It reads the chat,
// runs the pure turn (inbox-agent-turn.ts), and stores its replies as scheduled
// messages that `inbox-send` delivers, so a retry never sends one twice.
// Does nothing while INBOX_AI_MODEL is unset or the account's agent is off.

import type { KyselyDatabase } from "@carbon/database/client";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import { generateText, isStepCount, tool } from "ai";
import { type Kysely, sql } from "kysely";
import { z } from "zod";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import {
  isAgentRateLimited,
  type RateLimitCounts,
  silenceReason
} from "./inbox-agent-guards";
import {
  type AgentOption,
  type InteractiveReply,
  linkFollowUp,
  surveyReply
} from "./inbox-agent-options";
import {
  type AgentModel,
  type AgentStore,
  type AgentTurnInput,
  runAgentTurn
} from "./inbox-agent-turn";
import { inboxLanguageModel, inboxModelId } from "./inbox-ai";
import { isWhatsappWindowOpen } from "./inbox-channels";
import { gatewayMarkRead, getGateway } from "./inbox-clients";
import { isSocialChannel, socialWindow } from "./inbox-social";

const log = getLogger("jobs", "inbox-agent");

type Db = Kysely<KyselyDatabase>;
type Ids = { companyId: string; conversationId: string; messageId: string };

const MAX_HISTORY = 12;
const MAX_STEPS = 8;
/** Seconds between two replies of a turn, so they arrive in order. */
const REPLY_GAP_SECONDS = 3;
const MAX_KNOWLEDGE = 5;
/** A WhatsApp list holds ten rows. */
const MAX_OPTIONS = 10;

const iso = (expression: string) =>
  sql.raw(
    `to_char(${expression} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`
  );

function isReplyWindowOpen(
  channel: string,
  lastInboundAt: string | null,
  now: string
): boolean {
  if (isSocialChannel(channel)) {
    return socialWindow(lastInboundAt, now) === "open";
  }
  return isWhatsappWindowOpen(lastInboundAt, now);
}

type TurnRow = {
  text: string | null;
  attendedBy: "Person" | "Agent";
  assignee: string | null;
  handoffAt: string | null;
  lastInboundAt: string | null;
  lastTeamAt: string | null;
  previousInboundAt: string | null;
  hasNewerInbound: boolean;
  withinHours: boolean;
  account: string;
  phone: string;
  optOutAt: string | null;
  consentSentAt: string | null;
  instructions: string;
  consentMessage: string;
  handoffMessage: string;
  outOfHoursMessage: string;
  resumeMessage: string;
  fallbackMessage: string;
  errorMessage: string;
  optOutMessage: string;
  canHandOff: boolean;
  handoffAssignee: string | null;
  confirmHandoffMessage: string;
  menuMessage: string;
  menuLabel: string;
  nextStepMessage: string;
  fileMessage: string;
  sentFile: boolean;
  accountId: string;
  channel: string;
  wamid: string | null;
  replyOptionId: string | null;
};

/** Null: the agent does not answer this message (not inbound, or the account has no agent on). */
async function loadTurn(db: Db, p: Ids): Promise<TurnRow | null> {
  const { rows } = await sql<TurnRow>`
    select
      coalesce(nullif(m."bodyText", ''), (
        select string_agg(a."transcript", E'\n' order by a."createdAt") from "inboxAttachment" a
        where a."messageId" = m."id" and a."companyId" = m."companyId" and a."transcript" is not null
      )) as "text",
      exists (select 1 from "inboxAttachment" a where a."messageId" = m."id" and a."companyId" = m."companyId"
        and (a."contentType" like 'image/%' or a."contentType" = 'application/pdf')) as "sentFile",
      c."attendedBy", c."assignee", c."account", c."channel", coalesce(c."contactPhone", c."contactExternalId") as "phone",
      ${iso('c."agentHandoffAt"')} as "handoffAt",
      ${iso('c."lastInboundAt"')} as "lastInboundAt",
      ${iso(`(select max(t."receivedAt") from "inboxMessage" t where t."conversationId" = c."id"
        and t."companyId" = c."companyId" and t."direction" = 'Outbound' and not t."byAgent"
        and (t."deliveryStatus" is null or t."deliveryStatus" in ('Scheduled', 'Sending', 'Sent')))`)} as "lastTeamAt",
      ${iso(`(select max(t."receivedAt") from "inboxMessage" t where t."conversationId" = c."id"
        and t."companyId" = c."companyId" and t."direction" = 'Inbound' and t."id" <> m."id"
        and t."receivedAt" <= m."receivedAt")`)} as "previousInboundAt",
      exists (select 1 from "inboxMessage" t where t."conversationId" = c."id" and t."companyId" = c."companyId"
        and t."direction" = 'Inbound' and (t."receivedAt", t."createdAt") > (m."receivedAt", m."createdAt")) as "hasNewerInbound",
      coalesce(
        extract(isodow from l.t)::int = any (coalesce(s."businessDays", '{1,2,3,4,5}'))
        and l.t::time >= coalesce(s."businessHoursStart", '09:00') and l.t::time < coalesce(s."businessHoursEnd", '18:00')
        and not exists (select 1 from "inboxHoliday" h where h."companyId" = c."companyId" and h."date" = l.t::date),
        false) as "withinHours",
      ${iso('k."optOutAt"')} as "optOutAt", ${iso('k."consentSentAt"')} as "consentSentAt",
      f."instructions", f."consentMessage", f."handoffMessage", f."outOfHoursMessage", f."resumeMessage",
      f."fallbackMessage", f."errorMessage", f."optOutMessage", f."canHandOff", f."handoffAssignee",
      f."confirmHandoffMessage", f."menuMessage", f."menuLabel", f."nextStepMessage", f."fileMessage", f."accountId",
      m."externalId" as "wamid", m."replyOptionId"
    from "inboxMessage" m
    join "inboxConversation" c on c."id" = m."conversationId" and c."companyId" = m."companyId"
    join "company" o on o."id" = c."companyId"
    join "inboxAccount" a on a."companyId" = c."companyId" and a."channel" = c."channel" and a."address" = c."account"
      and a."active" and a."agentEnabled"
    join "inboxAgentProfile" f on f."accountId" = a."id" and f."companyId" = a."companyId"
    left join "inboxSettings" s on s."companyId" = c."companyId"
    left join "inboxContact" k on k."companyId" = c."companyId" and k."account" = c."account" and k."phone" = coalesce(c."contactPhone", c."contactExternalId")
    cross join lateral (select now() at time zone coalesce(nullif(o."timezone", ''), 'America/Mexico_City') as t) l
    where m."id" = ${p.messageId} and m."companyId" = ${p.companyId} and m."conversationId" = ${p.conversationId}
      and m."direction" = 'Inbound' and c."channel" in ('WhatsApp', 'Instagram', 'Messenger')
      and coalesce(c."contactPhone", c."contactExternalId") is not null
      and not c."isSpam" and c."mergedIntoId" is null
  `.execute(db);
  return rows[0] ?? null;
}

async function loadOptions(
  db: Db,
  companyId: string,
  accountId: string
): Promise<AgentOption[]> {
  return db
    .selectFrom("inboxAgentOption")
    .select([
      "id",
      "title",
      "description",
      "answer",
      "url",
      "instructions",
      "isQuickReply",
      "isFileReply"
    ])
    .where("companyId", "=", companyId)
    .where("accountId", "=", accountId)
    .where("active", "=", true)
    .orderBy("sortOrder", "asc")
    .orderBy("id", "asc")
    .limit(MAX_OPTIONS)
    .execute();
}

async function loadHistory(
  db: Db,
  p: Ids
): Promise<NonNullable<AgentTurnInput["history"]>> {
  const { rows } = await sql<{
    direction: string;
    byAgent: boolean;
    text: string;
  }>`
    select * from (
      select "direction", "byAgent", "bodyText" as "text", "receivedAt", "id" from "inboxMessage"
      where "companyId" = ${p.companyId} and "conversationId" = ${p.conversationId} and "id" <> ${p.messageId}
        and coalesce("bodyText", '') <> '' and ("deliveryStatus" is null or "deliveryStatus" = 'Sent')
      order by "receivedAt" desc, "id" desc limit ${MAX_HISTORY}
    ) t order by "receivedAt", "id"
  `.execute(db);
  return rows.map((r) => ({
    from: r.direction === "Inbound" ? "customer" : r.byAgent ? "agent" : "team",
    text: r.text
  }));
}

function agentStore(
  db: Db,
  p: Ids,
  row: TurnRow,
  onHandoffAssigned?: () => void
): AgentStore {
  const contact = {
    companyId: p.companyId,
    account: row.account,
    phone: row.phone
  };
  async function setContact(values: Record<string, string>) {
    await db
      .insertInto("inboxContact")
      .values({ ...contact, ...values })
      .onConflict((oc) =>
        oc
          .columns(["companyId", "account", "phone"])
          .doUpdateSet({ ...values, updatedAt: datetime.timestamp() })
      )
      .execute();
  }
  /** Moves the chat and writes its history line in one transaction. */
  async function move(
    from: "Person" | "Agent",
    to: "Person" | "Agent",
    reason: string
  ): Promise<boolean> {
    const moved = await db.transaction().execute(async (trx) => {
      const updated = await sql`
        update "inboxConversation" set "attendedBy" = ${to}::"inboxAttendedBy",
          "agentHandoffAt" = ${to === "Person" ? sql`now()` : sql`null`},
          "assignee" = ${to === "Person" && row.handoffAssignee ? row.handoffAssignee : sql.ref("assignee")}
        where "id" = ${p.conversationId} and "companyId" = ${p.companyId}
          and "attendedBy" = ${from}::"inboxAttendedBy"
        returning "id"
      `.execute(trx);
      if (updated.rows.length === 0) return false;
      await trx
        .insertInto("inboxEvent")
        .values({
          companyId: p.companyId,
          conversationId: p.conversationId,
          type: "AttendedBy",
          data: JSON.stringify({ from, to, reason, by: "agent" }) as never,
          createdBy: "system"
        })
        .execute();
      return true;
    });
    if (moved && to === "Person" && row.handoffAssignee) {
      onHandoffAssigned?.();
    }
    return moved;
  }
  return {
    takeBack: () => move("Person", "Agent", "unattended"),
    handOff: (reason) => move("Agent", "Person", reason.slice(0, 200)),
    saveContact: (data) =>
      setContact(
        Object.fromEntries(
          Object.entries(data).filter(([, v]) => !!v?.trim())
        ) as Record<string, string>
      ),
    optOut: () => setContact({ optOutAt: datetime.timestamp() }),
    consentSent: () => setContact({ consentSentAt: datetime.timestamp() }),
    async searchKnowledge(question) {
      const { rows } = await sql<{ title: string; body: string }>`
        select "title", "body" from "inboxKnowledge",
          replace(plainto_tsquery('spanish', ${question})::text, '&', '|') raw
        where "companyId" = ${p.companyId} and "active" and raw <> ''
          and to_tsvector('spanish', "title" || ' ' || "body") @@ raw::tsquery
        order by ts_rank(to_tsvector('spanish', "title" || ' ' || "body"), raw::tsquery) desc
        limit ${MAX_KNOWLEDGE}
      `.execute(db);
      return rows;
    }
  };
}

function agentModel(modelId: string): AgentModel {
  return async (p, t) => {
    const out = await generateText({
      model: inboxLanguageModel(modelId),
      maxRetries: 1,
      instructions: p.system,
      prompt: p.prompt,
      stopWhen: isStepCount(MAX_STEPS),
      tools: {
        search_knowledge: tool({
          description:
            "Search the company's approved answers about products, care, warranty and conditions. Call it before answering any such question.",
          inputSchema: z.object({ question: z.string().max(300) }),
          execute: (i) => t.search_knowledge(i)
        }),
        save_contact: tool({
          description:
            "Save what the customer told you about themselves, as soon as they say it.",
          inputSchema: z.object({
            name: z.string().max(120).optional(),
            organization: z.string().max(160).optional(),
            email: z.string().max(160).optional(),
            city: z.string().max(120).optional()
          }),
          execute: (i) => t.save_contact(i)
        }),
        ...(t.transfer_to_person
          ? {
              transfer_to_person: tool({
                description:
                  "Hand the chat to a person of the team. Only when the customer explicitly asks for a person. Write nothing after it.",
                inputSchema: z.object({ reason: z.string().max(200) }),
                execute: (i: { reason: string }) =>
                  (
                    t.transfer_to_person as NonNullable<
                      typeof t.transfer_to_person
                    >
                  )(i)
              })
            }
          : {}),
        ...(t.send_link
          ? {
              send_link: tool({
                description:
                  "Send the customer the link of one option, as a button. Use the option's exact title. Write nothing after it.",
                inputSchema: z.object({ option: z.string().max(40) }),
                execute: (i: { option: string }) =>
                  (t.send_link as NonNullable<typeof t.send_link>)(i)
              })
            }
          : {})
      }
    });
    return {
      text: out.text,
      inputTokens: out.usage?.inputTokens ?? 0,
      outputTokens: out.usage?.outputTokens ?? 0
    };
  };
}

/** Stores the replies as scheduled sends. The send token makes a retry store nothing twice. */
export async function storeAgentReplies(
  db: Db,
  p: Ids & {
    phone: string;
    replies: string[];
    interactive?: (object | null)[];
  }
): Promise<string[]> {
  if (p.replies.length === 0) return [];
  const rows = await db
    .insertInto("inboxMessage")
    .values(
      p.replies.map((text, n) => ({
        companyId: p.companyId,
        conversationId: p.conversationId,
        direction: "Outbound" as const,
        dedupeKey: `agent:${p.messageId}:${n}`,
        sendToken: `agent:${p.messageId}:${n}`,
        toAddresses: [p.phone],
        bodyText: text,
        interactive: p.interactive?.[n]
          ? (JSON.stringify(p.interactive[n]) as never)
          : null,
        byAgent: true,
        deliveryStatus: "Scheduled" as const,
        // One millisecond apart: the thread sorts by this time, and one insert has one now().
        receivedAt: sql<string>`now() + make_interval(secs => ${n}::float8 / 1000)`,
        sendAt: sql<string>`now() + make_interval(secs => ${n * REPLY_GAP_SECONDS})`,
        createdBy: "system"
      }))
    )
    .onConflict((oc) => oc.columns(["companyId", "dedupeKey"]).doNothing())
    .returning("id")
    .execute();
  return rows.map((r) => r.id);
}

async function loadRateLimitCounts(
  db: Db,
  companyId: string,
  conversationId: string,
  messageId: string
): Promise<RateLimitCounts> {
  const { rows } = await sql<RateLimitCounts>`
    select
      count(*) filter (
        where "conversationId" = ${conversationId}
          and "createdAt" >= now() - interval '10 minutes'
      )::int as "turnsLast10m",
      count(*) filter (
        where "conversationId" = ${conversationId}
          and "createdAt" >= now() - interval '1 hour'
      )::int as "turnsLast1h",
      count(*)::int as "companyTurnsLast24h"
    from "inboxAgentTurn"
    where "companyId" = ${companyId}
      and "messageId" <> ${messageId}
      and "status" <> 'Silent'
      and "createdAt" >= now() - interval '24 hours'
  `.execute(db);
  return (
    rows[0] ?? {
      turnsLast10m: 0,
      turnsLast1h: 0,
      companyTurnsLast24h: 0
    }
  );
}

export async function answerMessage(
  db: Db,
  p: Ids,
  model: AgentModel,
  modelId: string
): Promise<{
  status: string;
  reason?: string | null;
  skipped?: string;
  sendIds: string[];
  notifyAssigned?: boolean;
}> {
  const row = await loadTurn(db, p);
  if (!row) return { status: "skipped", reason: "no-agent", sendIds: [] };
  // Takes the turn; a finished one is never run again.
  await db
    .insertInto("inboxAgentTurn")
    .values(p)
    .onConflict((oc) => oc.columns(["companyId", "messageId"]).doNothing())
    .execute();
  const turn = await db
    .selectFrom("inboxAgentTurn")
    .select(["id", "status"])
    .where("companyId", "=", p.companyId)
    .where("messageId", "=", p.messageId)
    .executeTakeFirstOrThrow();
  if (turn.status !== "Running")
    return { status: "skipped", reason: "done", sendIds: [] };

  const now = datetime.timestamp();
  const windowOpen = isReplyWindowOpen(row.channel, row.lastInboundAt, now);
  const willSilence =
    row.hasNewerInbound ||
    !windowOpen ||
    silenceReason({
      attendedBy: row.attendedBy,
      handoffAt: row.handoffAt,
      optOutAt: row.optOutAt,
      lastTeamAt: row.lastTeamAt,
      now
    });

  let notifyAssigned = false;
  const store = agentStore(db, p, row, () => {
    notifyAssigned = true;
  });

  if (!willSilence) {
    const counts = await loadRateLimitCounts(
      db,
      p.companyId,
      p.conversationId,
      p.messageId
    );
    const limited = isAgentRateLimited(counts);
    if (limited === "conversation") {
      log.warning("Inbox agent conversation rate limit reached", {
        ...p,
        ...counts
      });
      await store.handOff("rate-limited");
      await db
        .updateTable("inboxAgentTurn")
        .set({
          status: "Silent",
          reason: "rate-limited",
          finishedAt: datetime.timestamp()
        })
        .where("id", "=", turn.id)
        .where("companyId", "=", p.companyId)
        .execute();
      return {
        status: "Silent",
        reason: "rate-limited",
        sendIds: [],
        notifyAssigned
      };
    }
    if (limited === "company") {
      log.warning("Inbox agent company daily rate limit reached", {
        ...p,
        ...counts
      });
      await db
        .updateTable("inboxAgentTurn")
        .set({
          status: "Silent",
          reason: "rate-limited",
          finishedAt: datetime.timestamp()
        })
        .where("id", "=", turn.id)
        .where("companyId", "=", p.companyId)
        .execute();
      return {
        status: "skipped",
        reason: "rate-limited",
        skipped: "rate-limited",
        sendIds: [],
        notifyAssigned: false
      };
    }
  }

  // Read marks and typing are WhatsApp's only.
  if (
    row.channel === "WhatsApp" &&
    row.attendedBy === "Agent" &&
    !row.optOutAt &&
    row.wamid
  ) {
    const gateway = getGateway();
    if (gateway)
      await gatewayMarkRead(gateway, {
        phoneNumberId: row.account,
        messageId: row.wamid,
        typing: true
      });
  }
  const result = await runAgentTurn(
    {
      ...row,
      now,
      text: row.text ?? "",
      history: await loadHistory(db, p),
      windowOpen,
      contact: row,
      profile: row,
      menu: {
        menuMessage: row.menuMessage,
        menuLabel: row.menuLabel,
        nextStepMessage: row.nextStepMessage,
        fileMessage: row.fileMessage,
        options: await loadOptions(db, p.companyId, row.accountId)
      }
    },
    store,
    model
  );
  return db.transaction().execute(async (trx) => {
    const sendIds = await storeAgentReplies(trx, {
      ...p,
      phone: row.phone,
      replies: result.replies,
      interactive: result.interactive
    });
    await trx
      .updateTable("inboxAgentTurn")
      .set({
        status: result.status,
        reason: result.reason,
        tools: result.tools,
        model: modelId,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        finishedAt: datetime.timestamp()
      })
      .where("id", "=", turn.id)
      .where("companyId", "=", p.companyId)
      .execute();
    return {
      status: result.status,
      reason: result.reason,
      sendIds,
      notifyAssigned
    };
  });
}

/** Out of retries: hands off to a person and tells the customer if reachable. */
export async function failTurn(
  db: Db,
  p: Ids,
  error: string
): Promise<{ sendIds: string[]; notifyAssigned: boolean }> {
  return db.transaction().execute(async (trx) => {
    const failed = await trx
      .updateTable("inboxAgentTurn")
      .set({
        status: "Failed",
        reason: error.slice(0, 500),
        finishedAt: datetime.timestamp()
      })
      .where("companyId", "=", p.companyId)
      .where("messageId", "=", p.messageId)
      .where("status", "=", "Running")
      .returning("id")
      .executeTakeFirst();
    if (!failed) return { sendIds: [], notifyAssigned: false };
    const row = await loadTurn(trx, p);
    if (!row || row.attendedBy === "Person")
      return { sendIds: [], notifyAssigned: false };
    const moved = await sql<{ assignee: string | null }>`
      update "inboxConversation" set
        "attendedBy" = 'Person'::"inboxAttendedBy",
        "agentHandoffAt" = now(),
        "assignee" = coalesce("assignee", ${row.handoffAssignee})
      where "id" = ${p.conversationId} and "companyId" = ${p.companyId}
        and "attendedBy" = 'Agent'::"inboxAttendedBy"
      returning "assignee"
    `.execute(trx);
    if (moved.rows.length > 0) {
      await trx
        .insertInto("inboxEvent")
        .values({
          companyId: p.companyId,
          conversationId: p.conversationId,
          type: "AttendedBy",
          data: JSON.stringify({
            from: "Agent",
            to: "Person",
            reason: "turn-failed",
            by: "agent"
          }) as never,
          createdBy: "system"
        })
        .execute();
    }
    const notifyAssigned =
      moved.rows.length > 0 && !row.assignee && !!moved.rows[0]?.assignee;
    const now = datetime.timestamp();
    const canTell =
      !row.optOutAt &&
      !!row.errorMessage.trim() &&
      isReplyWindowOpen(row.channel, row.lastInboundAt, now);
    const sendIds = canTell
      ? await storeAgentReplies(trx, {
          ...p,
          phone: row.phone,
          replies: [row.errorMessage.trim()]
        })
      : [];
    return { sendIds, notifyAssigned };
  });
}

const sends = (companyId: string, ids: string[]) =>
  ids.map((id) => ({
    id,
    name: "carbon/inbox-send" as const,
    data: { companyId, messageId: id }
  }));

const assignedNoticeEvent = (companyId: string, conversationId: string) => ({
  name: "carbon/inbox-notify" as const,
  data: {
    companyId,
    conversationId,
    kind: "assigned" as const
  }
});

export const inboxAgentFunction = inngest.createFunction(
  {
    id: "inbox-agent",
    retries: 2,
    // One turn at a time per chat: the burst check then sees the newest message.
    concurrency: { limit: 1, key: "event.data.conversationId" },
    onFailure: async ({ event, error, step }) => {
      const p = event.data.event.data;
      const failed = await step.run("tell", () =>
        failTurn(getJobDatabaseClient(), p, error.message)
      );
      log.error("Inbox agent turn failed after retries", { ...p, error });
      if (failed.sendIds.length)
        await step.sendEvent("send", sends(p.companyId, failed.sendIds));
      if (failed.notifyAssigned)
        await step.sendEvent(
          "notify",
          assignedNoticeEvent(p.companyId, p.conversationId)
        );
    }
  },
  { event: "carbon/inbox-agent" },
  async ({ event, step }) => {
    const modelId = inboxModelId("text");
    if (!modelId) return { status: "skipped", reason: "ai-off" };
    const result = await step.run("answer", () =>
      answerMessage(
        getJobDatabaseClient(),
        event.data,
        agentModel(modelId),
        modelId
      )
    );
    if (result.sendIds.length)
      await step.sendEvent("send", sends(event.data.companyId, result.sendIds));
    if (result.notifyAssigned)
      await step.sendEvent(
        "notify",
        assignedNoticeEvent(event.data.companyId, event.data.conversationId)
      );
    if (result.skipped === "rate-limited") {
      return { skipped: "rate-limited" };
    }
    return result;
  }
);

// ─── Messages the agent starts ─────────────────────────────────────────────────

/** Hours after a close in which the survey may still go. */
const SURVEY_HOURS = 6;
/** A reminder goes between these hours after the link, and never outside the 24 h window. */
const FOLLOW_UP_HOURS = { from: 2, to: 20 };
const WINDOW_HOURS = 23;
const SWEEP_LIMIT = 200;

type Proactive = {
  companyId: string;
  conversationId: string;
  phone: string;
  key: string;
  reply: InteractiveReply;
};

/** The dedupe key is the claim: the same close or link never sends twice. */
async function storeProactive(db: Db, rows: Proactive[]) {
  if (rows.length === 0) return [];
  return db
    .insertInto("inboxMessage")
    .values(
      rows.map((r) => ({
        companyId: r.companyId,
        conversationId: r.conversationId,
        direction: "Outbound" as const,
        dedupeKey: r.key,
        sendToken: r.key,
        toAddresses: [r.phone],
        bodyText: r.reply.text,
        interactive: JSON.stringify(r.reply.interactive) as never,
        byAgent: true,
        deliveryStatus: "Scheduled" as const,
        sendAt: sql<string>`now()`,
        createdBy: "system"
      }))
    )
    .onConflict((oc) => oc.columns(["companyId", "dedupeKey"]).doNothing())
    .returning(["id", "companyId"])
    .execute();
}

/** Chats of an account with the agent on, window open, contact not opted out. */
const REACHABLE = sql`
  join "inboxAccount" a on a."companyId" = c."companyId" and a."channel" = c."channel" and a."address" = c."account"
    and a."active" and a."agentEnabled"
  join "inboxAgentProfile" f on f."accountId" = a."id" and f."companyId" = a."companyId"
  where c."channel" in ('WhatsApp', 'Instagram', 'Messenger')
      and coalesce(c."contactPhone", c."contactExternalId") is not null and not c."isSpam" and c."mergedIntoId" is null
    and c."lastInboundAt" > now() - make_interval(hours => ${WINDOW_HOURS})
    and not exists (select 1 from "inboxContact" k where k."companyId" = c."companyId" and k."account" = c."account"
      and k."phone" = coalesce(c."contactPhone", c."contactExternalId") and k."optOutAt" is not null)`;

/** One survey per close of a chat, once. */
export async function scheduleSurveys(db: Db) {
  const { rows } = await sql<{
    companyId: string;
    conversationId: string;
    phone: string;
    message: string;
    eventId: string;
  }>`
    select distinct on (c."id") c."companyId", c."id" as "conversationId", coalesce(c."contactPhone", c."contactExternalId") as "phone",
      f."surveyMessage" as "message", e."id" as "eventId"
    from "inboxEvent" e
    join "inboxConversation" c on c."id" = e."conversationId" and c."companyId" = e."companyId"
    ${REACHABLE}
      and c."status" = 'Closed' and trim(f."surveyMessage") <> ''
      and e."type" = 'Closed' and e."createdAt" > now() - make_interval(hours => ${SURVEY_HOURS})
      and not exists (select 1 from "inboxMessage" m where m."companyId" = c."companyId"
        and m."dedupeKey" = 'survey:' || e."id")
    order by c."id", e."createdAt" desc
    limit ${SWEEP_LIMIT}
  `.execute(db);
  return storeProactive(
    db,
    rows.map((r) => ({
      ...r,
      key: `survey:${r.eventId}`,
      reply: surveyReply(r.message, r.conversationId)
    }))
  );
}

/** One reminder per link the customer did nothing with, from 08:00 to 21:00; a person's chat gets none. */
export async function scheduleLinkFollowUps(db: Db) {
  const { rows } = await sql<{
    companyId: string;
    conversationId: string;
    phone: string;
    message: string;
    messageId: string;
    interactive: Record<string, unknown>;
  }>`
    select distinct on (c."id") c."companyId", c."id" as "conversationId", coalesce(c."contactPhone", c."contactExternalId") as "phone",
      f."linkFollowUpMessage" as "message", m."id" as "messageId", m."interactive"
    from "inboxMessage" m
    join "inboxConversation" c on c."id" = m."conversationId" and c."companyId" = m."companyId"
    ${REACHABLE}
      and exists (select 1 from "company" o where o."id" = c."companyId"
        and (now() at time zone coalesce(nullif(o."timezone", ''), 'America/Mexico_City'))::time between '08:00' and '21:00')
      and c."status" = 'Open' and c."attendedBy" = 'Agent' and trim(f."linkFollowUpMessage") <> ''
      and m."byAgent" and m."deliveryStatus" = 'Sent' and m."interactive"->>'type' = 'cta_url'
      and m."dedupeKey" not like 'followup:%'
      and m."receivedAt" between now() - make_interval(hours => ${FOLLOW_UP_HOURS.to})
        and now() - make_interval(hours => ${FOLLOW_UP_HOURS.from})
      and c."lastInboundAt" <= m."receivedAt"
      and not exists (select 1 from "inboxMessage" x where x."companyId" = c."companyId"
        and x."dedupeKey" = 'followup:' || m."id")
    order by c."id", m."receivedAt" desc
    limit ${SWEEP_LIMIT}
  `.execute(db);
  return storeProactive(
    db,
    rows.map((r) => ({
      ...r,
      key: `followup:${r.messageId}`,
      reply: linkFollowUp(r.message, r.interactive)
    }))
  );
}

export const inboxAgentSweepFunction = inngest.createFunction(
  { id: "inbox-agent-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "*/10 * * * *" },
  async ({ step }) => {
    const stored = await step.run("store", async () => {
      const db = getJobDatabaseClient();
      return [
        ...(await scheduleSurveys(db)),
        ...(await scheduleLinkFollowUps(db))
      ];
    });
    if (stored.length)
      await step.sendEvent(
        "send",
        stored.map((m) => ({
          id: m.id,
          name: "carbon/inbox-send" as const,
          data: { companyId: m.companyId, messageId: m.id }
        }))
      );
    return { sent: stored.length };
  }
);
