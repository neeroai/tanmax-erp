// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Inbox AI jobs: the classifier (opens or updates a case after a customer
// message) and the decision card (the AI's reading of a case). Both do nothing
// while INBOX_AI_MODEL is unset. Text from customers is untrusted: the prompts
// delimit it and the checks after the model live in inbox-ai-prompts.ts.

import { createOpenAI } from "@ai-sdk/openai";
import type { Database } from "@carbon/database";
import type { KyselyDatabase } from "@carbon/database/client";
import { getEnv } from "@carbon/env";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import { generateText, Output } from "ai";
import { type Kysely, sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import {
  type CaseTypeOption,
  type CardInput,
  cardInstructions,
  cardSchema,
  cardThreadText,
  type ClassifierOutput,
  classifierInstructions,
  classifierSchema,
  classifierThreadText,
  mergeCaseData,
  mergeFolios,
  normalizeCard,
  normalizeClassification,
  parseCaseData,
  plainText,
  readableAttachments,
  type ThreadMessage,
  threadHaystack
} from "./inbox-ai-prompts";
import { downloadInboxFile } from "./inbox-clients";

const log = getLogger("jobs", "inbox-ai");

type Db = Kysely<KyselyDatabase>;

/** Tries per change of the thread; a failing card is then left alone. */
const MAX_CARD_ATTEMPTS = 2;
/** Cases the card sweep rebuilds per run. */
export const CARD_SWEEP_LIMIT = 4;

// ─── Model ─────────────────────────────────────────────────────────────────────

/** `provider/model` for the AI Gateway (an OpenAI-compatible endpoint), or null when the AI is off. */
export function inboxModelId(kind: "text" | "files"): string | null {
  const id = (
    kind === "text"
      ? getEnv("INBOX_AI_MODEL")
      : (getEnv("INBOX_AI_MODEL_FILES") ?? "")
  )?.trim();
  return id ? id : null;
}

let loggedOff = false;
function aiIsOff(): boolean {
  if (inboxModelId("text")) return false;
  if (!loggedOff) {
    loggedOff = true;
    log.info("INBOX_AI_MODEL is not set: the Inbox AI jobs do nothing");
  }
  return true;
}

export function inboxLanguageModel(id: string) {
  const provider = createOpenAI({
    apiKey: getEnv("AI_API_KEY") || "mock-key",
    baseURL: getEnv("AI_BASE_URL"),
    fetch: (url, init) =>
      fetch(url, { ...init, signal: AbortSignal.timeout(90_000) })
  });
  return provider.chat(id);
}

// ─── Reads ─────────────────────────────────────────────────────────────────────

type MessageRow = {
  id: string;
  direction: "Inbound" | "Outbound";
  channel: Database["public"]["Enums"]["inboxChannel"];
  from: string | null;
  fromName: string | null;
  subject: string | null;
  bodyText: string | null;
  bodyHtml: string | null;
  receivedAt: string;
};

type AttachmentRow = {
  messageId: string;
  name: string;
  contentType: string | null;
  size: number | null;
  storagePath: string | null;
  transcript: string | null;
};

async function loadThread(
  db: Db,
  companyId: string,
  conversationId: string,
  limit: number
): Promise<{ messages: ThreadMessage[]; attachments: AttachmentRow[] }> {
  const { rows } = await sql<MessageRow>`
    select * from (
      select m."id", m."direction", c."channel", m."fromAddress" as "from", m."fromName",
        m."subject", m."bodyText", m."bodyHtml", m."receivedAt"::text as "receivedAt"
      from "inboxMessage" m
      join "inboxConversation" c on c."id" = m."conversationId" and c."companyId" = m."companyId"
      where m."companyId" = ${companyId} and m."conversationId" = ${conversationId}
        and (
          not m."isNoise"
          or coalesce(m."fromAddress", '') ~* 'mailer-daemon|postmaster|^bounces?[@+._-]'
          or coalesce(m."subject", '') ~* '^(delivery status notification|undeliverable)'
        )
        and (m."deliveryStatus" is null or m."deliveryStatus" = 'Sent')
      order by m."receivedAt" desc, m."id" desc
      limit ${limit}
    ) t order by "receivedAt" asc, "id" asc
  `.execute(db);
  const ids = rows.map((r) => r.id);
  const attachments = ids.length
    ? (
        await sql<AttachmentRow>`
          select a."messageId", a."name", a."contentType", a."size", a."storagePath", a."transcript"
          from "inboxAttachment" a
          where a."companyId" = ${companyId} and a."messageId" in (${sql.join(ids)})
          order by a."createdAt", a."id"
        `.execute(db)
      ).rows
    : [];
  const messages = rows.map((r): ThreadMessage => ({
    id: r.id,
    direction: r.direction,
    channel: r.channel,
    from: r.from,
    fromName: r.fromName,
    subject: r.subject,
    text: plainText(r.bodyText, r.bodyHtml),
    receivedAt: r.receivedAt,
    attachments: attachments
      .filter((a) => a.messageId === r.id)
      .map((a) => ({ name: a.name, transcript: a.transcript }))
  }));
  return { messages, attachments };
}

/** None for a conversation of an account that does not classify (a store chat). */
async function loadTypes(
  db: Db,
  companyId: string,
  conversationId: string
): Promise<CaseTypeOption[]> {
  const { rows } = await sql<{ off: boolean }>`
    select exists (
      select 1 from "inboxConversation" c
      join "inboxAccount" a on a."companyId" = c."companyId" and a."channel" = c."channel" and a."address" = c."account"
      where c."id" = ${conversationId} and c."companyId" = ${companyId} and not a."classifyCaseTypes"
    ) as "off"
  `.execute(db);
  if (rows[0]?.off) return [];
  return db
    .selectFrom("inboxCaseType")
    .select(["id", "name"])
    .where("companyId", "=", companyId)
    .where("active", "=", true)
    .orderBy("name")
    .execute();
}

const MAX_CORRECTIONS = 20;

/** The newest notes that say the AI was wrong (`IA: …`, as the card writes them). */
async function loadCorrections(db: Db, companyId: string): Promise<string[]> {
  const { rows } = await sql<{ body: string }>`
    select "body" from "inboxNote"
    where "companyId" = ${companyId} and "deletedAt" is null and "body" ilike 'IA:%'
    order by "createdAt" desc limit ${MAX_CORRECTIONS}
  `.execute(db);
  return rows.map((r) => r.body);
}

// ─── Classifier ────────────────────────────────────────────────────────────────

export type ClassifyResult =
  | { status: "skipped"; reason: string }
  | { status: "opened" | "updated"; caseId: string };

type ConversationRow = {
  status: string;
  isSpam: boolean;
  isNoise: boolean;
  channel: string;
  counterparty: string | null;
  today: string;
};

type OpenCaseRow = {
  id: string;
  caseTypeId: string | null;
  typeConfirmedBy: string | null;
  data: unknown;
};

export async function classifyMessage(
  db: Db,
  p: { companyId: string; conversationId: string; messageId: string },
  readFile: (
    path: string,
    companyId?: string
  ) => Promise<Uint8Array> = downloadInboxFile
): Promise<ClassifyResult> {
  const { companyId, conversationId, messageId } = p;
  const textModelId = inboxModelId("text");
  if (!textModelId) return { status: "skipped", reason: "ai-off" };

  const conversation = (
    await sql<ConversationRow>`
      select "status", "isSpam", "isNoise", "channel", "counterparty",
        company_today("companyId")::text as "today"
      from "inboxConversation" where "id" = ${conversationId} and "companyId" = ${companyId}
    `.execute(db)
  ).rows[0];
  if (!conversation) return { status: "skipped", reason: "no-conversation" };
  if (
    conversation.isSpam ||
    conversation.isNoise ||
    conversation.channel === "Internal" ||
    conversation.counterparty === "System"
  ) {
    return { status: "skipped", reason: "not-a-request" };
  }

  const { messages, attachments } = await loadThread(
    db,
    companyId,
    conversationId,
    MAX_THREAD
  );
  const message = messages.find((m) => m.id === messageId);
  if (!message || message.direction !== "Inbound") {
    return { status: "skipped", reason: "not-inbound" };
  }

  const [types, corrections] = await Promise.all([
    loadTypes(db, companyId, conversationId),
    loadCorrections(db, companyId)
  ]);
  const system = classifierInstructions(conversation.today, types, corrections);
  const schema = classifierSchema(types.map((t) => t.name));
  const prompt = classifierThreadText(messages, messageId);
  const model = inboxLanguageModel(textModelId);

  const first = await generateText({
    model,
    maxRetries: 2,
    instructions: system,
    output: Output.object({ schema }),
    prompt
  });
  let out = first.output as ClassifierOutput;
  let readFiles = false;

  const fileModelId = inboxModelId("files");
  const readable = fileModelId
    ? readableAttachments(
        attachments
          .filter((a) => a.messageId === messageId)
          .map((a) => ({
            name: a.name,
            contentType: a.contentType,
            size: a.size,
            storagePath: a.storagePath
          }))
      )
    : [];
  if (fileModelId && readable.length > 0) {
    const hint =
      out.type !== "none"
        ? `Case type detected: ${out.type}.`
        : "Read the attachments to classify the request and extract its data.";
    const parts: Array<
      | { type: "text"; text: string }
      | { type: "file"; data: Uint8Array; mediaType: string; filename: string }
    > = [
      {
        type: "text",
        text: `${prompt}\n\nRead the attachments too. ${hint}`
      }
    ];
    for (const a of readable) {
      try {
        parts.push({
          type: "file",
          data: await readFile(a.storagePath as string, companyId),
          mediaType: a.contentType as string,
          filename: a.name
        });
      } catch (error) {
        log.warning("Inbox attachment could not be read for the AI", {
          companyId,
          messageId,
          name: a.name,
          error
        });
      }
    }
    if (parts.length > 1) {
      const second = await generateText({
        model: inboxLanguageModel(fileModelId),
        maxRetries: 2,
        instructions: system,
        output: Output.object({ schema }),
        messages: [{ role: "user", content: parts }]
      });
      const s = second.output as ClassifierOutput;
      // When the text-only pass could not classify without attachments, take the multimodal classification too.
      out =
        out.type === "none"
          ? s
          : { ...out, data: s.data, missing: s.missing, folios: s.folios };
      readFiles = true;
    }
  }

  const result = normalizeClassification(out, {
    types,
    haystack: threadHaystack(messages),
    trustFolios: readFiles
  });
  const data = mergeFolios(result.data, result.folios);

  return db.transaction().execute(async (trx): Promise<ClassifyResult> => {
    const open = (
      await sql<OpenCaseRow>`
        select "id", "caseTypeId", "typeConfirmedBy", "data" from "inboxCase"
        where "companyId" = ${companyId} and "conversationId" = ${conversationId}
          and "status" in ('Team', 'Waiting', 'Ready') and "mergedIntoId" is null
        order by "createdAt" desc limit 1 for update
      `.execute(trx)
    ).rows[0];

    if (!open) {
      const created = await trx
        .insertInto("inboxCase")
        .values({
          companyId,
          conversationId,
          caseTypeId: result.caseTypeId,
          title: result.title,
          missing: result.missing,
          data: JSON.stringify(data) as never,
          origin: "Classifier",
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      await trx
        .insertInto("inboxEvent")
        .values({
          companyId,
          conversationId,
          caseId: created.id,
          type: "CaseOpened",
          data: JSON.stringify({
            from: null,
            to: "Team",
            title: result.title,
            caseTypeId: result.caseTypeId,
            origin: "Classifier"
          }) as never,
          createdBy: "system"
        })
        .execute();
      return { status: "opened", caseId: created.id };
    }

    // A person's choice of type wins; "none" never erases a type.
    const retype =
      !open.typeConfirmedBy &&
      result.caseTypeId !== null &&
      result.caseTypeId !== open.caseTypeId;
    await trx
      .updateTable("inboxCase")
      .set({
        missing: result.missing,
        data: JSON.stringify(
          mergeCaseData(parseCaseData(open.data), data)
        ) as never,
        ...(retype ? { caseTypeId: result.caseTypeId } : {}),
        updatedBy: "system",
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", open.id)
      .where("companyId", "=", companyId)
      .execute();
    if (retype) {
      await trx
        .insertInto("inboxEvent")
        .values({
          companyId,
          conversationId,
          caseId: open.id,
          type: "CaseType",
          data: JSON.stringify({
            from: open.caseTypeId,
            to: result.caseTypeId,
            by: "Classifier"
          }) as never,
          createdBy: "system"
        })
        .execute();
    }
    return { status: "updated", caseId: open.id };
  });
}

const MAX_THREAD = 30;

export const inboxClassifyFunction = inngest.createFunction(
  {
    id: "inbox-classify",
    retries: 2,
    concurrency: { limit: 1, key: "event.data.conversationId" }
  },
  { event: "carbon/inbox-classify" },
  async ({ event, step }) => {
    if (aiIsOff()) return { status: "skipped", reason: "ai-off" };
    const result = await step.run("classify", () =>
      classifyMessage(getJobDatabaseClient(), event.data)
    );
    if (result.status === "skipped") return result;
    await step.sendEvent("card", {
      name: "carbon/inbox-ai-card",
      data: { companyId: event.data.companyId, caseId: result.caseId }
    });
    return result;
  }
);

// ─── Decision card ─────────────────────────────────────────────────────────────

export type CardResult =
  | { status: "skipped"; reason: string }
  | { status: "built"; caseId: string };

type CaseRow = {
  id: string;
  conversationId: string;
  caseTypeId: string | null;
  status: string;
  ticketNumber: number | null;
};

export async function buildAiCard(
  db: Db,
  p: { companyId: string; caseId: string }
): Promise<CardResult> {
  const { companyId, caseId } = p;
  const modelId = inboxModelId("text");
  if (!modelId) return { status: "skipped", reason: "ai-off" };

  const kase = (
    await sql<CaseRow>`
      select k."id", k."conversationId", k."caseTypeId", k."status", c."ticketNumber"
      from "inboxCase" k
      join "inboxConversation" c on c."id" = k."conversationId" and c."companyId" = k."companyId"
      where k."id" = ${caseId} and k."companyId" = ${companyId}
    `.execute(db)
  ).rows[0];
  if (!kase || !["Team", "Waiting", "Ready"].includes(kase.status)) {
    return { status: "skipped", reason: "not-open" };
  }

  const { messages } = await loadThread(
    db,
    companyId,
    kase.conversationId,
    MAX_THREAD
  );
  if (messages.length === 0)
    return { status: "skipped", reason: "no-messages" };

  const [types, notes, others] = await Promise.all([
    loadTypes(db, companyId, kase.conversationId),
    sql<{ id: string; author: string; text: string }>`
      select n."id", coalesce(u."fullName", 'Team') as "author", n."body" as "text"
      from "inboxNote" n left join "user" u on u."id" = n."createdBy"
      where n."companyId" = ${companyId} and n."conversationId" = ${kase.conversationId}
        and n."deletedAt" is null
      order by n."createdAt" desc limit 20
    `.execute(db),
    sql<{ typeName: string | null; createdAt: string }>`
      select t."name" as "typeName", k."createdAt"::text as "createdAt"
      from "inboxCase" k left join "inboxCaseType" t on t."id" = k."caseTypeId" and t."companyId" = k."companyId"
      where k."companyId" = ${companyId} and k."conversationId" = ${kase.conversationId}
        and k."id" <> ${caseId} and k."status" in ('Team', 'Waiting', 'Ready')
      order by k."createdAt"
    `.execute(db)
  ]);

  const input: CardInput = {
    caseInfo: { ticketNumber: kase.ticketNumber, typeId: kase.caseTypeId },
    types,
    messages,
    notes: notes.rows.reverse().map((n) => ({
      id: n.id,
      author: n.author,
      text: n.text
    })),
    otherCases: others.rows
  };

  // Counted before the paid call, so a card that always fails stops.
  await sql`
    update "inboxCase" set
      "aiCardAttempts" = case when "aiCardTriedAt" is null or exists (
        select 1 from "inboxConversation" c where c."id" = "inboxCase"."conversationId"
          and c."companyId" = "inboxCase"."companyId" and c."lastMessageAt" > "inboxCase"."aiCardTriedAt"
      ) then 1 else "aiCardAttempts" + 1 end,
      "aiCardTriedAt" = now()
    where "id" = ${caseId} and "companyId" = ${companyId}
  `.execute(db);
  const { output } = await generateText({
    model: inboxLanguageModel(modelId),
    maxRetries: 2,
    instructions: cardInstructions(),
    output: Output.object({ schema: cardSchema(types.map((t) => t.name)) }),
    prompt: cardThreadText(input)
  });
  const card = normalizeCard(output, input);

  await db
    .updateTable("inboxCase")
    .set({
      aiCard: JSON.stringify(card) as never,
      aiCardAt: datetime.timestamp()
    })
    .where("id", "=", caseId)
    .where("companyId", "=", companyId)
    .execute();
  return { status: "built", caseId };
}

export const inboxAiCardFunction = inngest.createFunction(
  {
    id: "inbox-ai-card",
    // With the first run, MAX_CARD_ATTEMPTS.
    retries: 1,
    concurrency: { limit: 1, key: "event.data.caseId" }
  },
  { event: "carbon/inbox-ai-card" },
  async ({ event, step }) => {
    if (aiIsOff()) return { status: "skipped", reason: "ai-off" };
    return step.run("build", () =>
      buildAiCard(getJobDatabaseClient(), event.data)
    );
  }
);

/**
 * Open cases whose conversation has a message newer than their card (or no
 * card yet), the most recently active first, at most `limit`.
 */
export async function findStaleCardCases(
  db: Db,
  limit: number
): Promise<{ companyId: string; caseId: string }[]> {
  const { rows } = await sql<{ companyId: string; caseId: string }>`
    select k."companyId", k."id" as "caseId"
    from "inboxCase" k
    join "inboxConversation" c on c."id" = k."conversationId" and c."companyId" = k."companyId"
    where k."status" in ('Team', 'Waiting', 'Ready') and k."mergedIntoId" is null
      and c."status" = 'Open' and not c."isSpam" and not c."isNoise"
      and (k."aiCardAt" is null or c."lastMessageAt" > k."aiCardAt")
      and (k."aiCardTriedAt" is null or c."lastMessageAt" > k."aiCardTriedAt" or k."aiCardAttempts" < ${MAX_CARD_ATTEMPTS})
    order by c."lastMessageAt" desc
    limit ${limit}
  `.execute(db);
  return rows;
}

export const inboxAiCardSweepFunction = inngest.createFunction(
  { id: "inbox-ai-card-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "*/10 * * * *" },
  async ({ step }) => {
    if (aiIsOff()) return { status: "skipped", reason: "ai-off" };
    const stale = await step.run("find", () =>
      findStaleCardCases(getJobDatabaseClient(), CARD_SWEEP_LIMIT)
    );
    if (stale.length > 0) {
      await step.sendEvent(
        "cards",
        stale.map((s) => ({ name: "carbon/inbox-ai-card" as const, data: s }))
      );
    }
    return { status: "ok", cases: stale.length };
  }
);
