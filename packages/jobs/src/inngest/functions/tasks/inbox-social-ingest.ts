// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { KyselyDatabase } from "@carbon/database/client";
import type { Events } from "@carbon/lib/events";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import { type Kysely, sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import { SURVEY_THANKS, surveyAnswer } from "./inbox-agent-options";
import {
  attachmentStoragePath,
  MAX_INBOUND_ATTACHMENT_BYTES,
  safeFileName
} from "./inbox-channels";
import {
  downloadMetaFile,
  gatewaySocialProfile,
  getGateway,
  uploadInboxFile
} from "./inbox-clients";
import { lockInboxIngest } from "./inbox-email-ingest";
import { transcribeMessage } from "./inbox-transcripts";
import { chatFollowUps } from "./inbox-whatsapp-ingest";

const log = getLogger("jobs", "inbox-social-ingest");

type Db = Kysely<KyselyDatabase>;
type Item = Events["carbon/inbox-social-ingest"]["data"]["item"];

/** Time for our own send to store its id before its echo is compared with it. */
const ECHO_WAIT = "60s";

type StoredFile = {
  rowId: string;
  fileName: string;
  contentType: string | null;
  url: string;
};

export type SocialRegistration =
  | { status: "ignored" }
  | { status: "duplicate"; messageId: string }
  | {
      status: "created";
      conversationId: string;
      messageId: string;
      needsName: boolean;
      isSurvey: boolean;
      thanksId: string | null;
      files: StoredFile[];
    };

/**
 * Stores one message. The conversation is the one of this account and this
 * person; the mid is the dedupe key. An echo is a reply the team wrote outside
 * the Inbox: it is stored as theirs and takes the chat from the agent. Files
 * get their rows now and their contents afterwards.
 */
export async function registerSocialMessage(
  db: Db,
  companyId: string,
  m: Item
): Promise<SocialRegistration> {
  const account = await db
    .selectFrom("inboxAccount")
    .select(["id", "agentEnabled"])
    .where("companyId", "=", companyId)
    .where("channel", "=", m.channel)
    .where("address", "=", m.accountId)
    .where("active", "=", true)
    .executeTakeFirst();
  if (!account) {
    log.warning("Social webhook ignored: no active account for company", {
      companyId,
      channel: m.channel,
      accountId: m.accountId
    });
    return { status: "ignored" };
  }

  const dedupeKey = `social:${m.mid}`;
  const receivedAt = m.sentAt ?? datetime.timestamp();

  return db.transaction().execute(async (trx): Promise<SocialRegistration> => {
    await lockInboxIngest(trx, companyId);

    const existing = await trx
      .selectFrom("inboxMessage")
      .select("id")
      .where("companyId", "=", companyId)
      .where((eb) =>
        eb.or([
          eb("dedupeKey", "=", dedupeKey),
          eb("externalId", "=", m.mid),
          // A later part of a reply sent in several messages.
          sql<boolean>`${m.mid} = any("referenceIds")`
        ])
      )
      .executeTakeFirst();
    if (existing) return { status: "duplicate", messageId: existing.id };

    const open = await trx
      .selectFrom("inboxConversation")
      .select(["id", "contactName"])
      .where("companyId", "=", companyId)
      .where("channel", "=", m.channel)
      .where("account", "=", m.accountId)
      .where("contactExternalId", "=", m.contactId)
      .where("mergedIntoId", "is", null)
      .orderBy("lastMessageAt", "desc")
      .limit(1)
      .executeTakeFirst();

    let conversationId = open?.id;
    if (!conversationId) {
      const settings = await trx
        .selectFrom("inboxSettings")
        .select("defaultAssignee")
        .where("companyId", "=", companyId)
        .executeTakeFirst();
      const created = await trx
        .insertInto("inboxConversation")
        .values({
          companyId,
          channel: m.channel,
          account: m.accountId,
          contactExternalId: m.contactId,
          assignee: settings?.defaultAssignee ?? null,
          attendedBy: !m.echo && account.agentEnabled ? "Agent" : "Person",
          origin: m.origin,
          lastMessageAt: receivedAt,
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      conversationId = created.id;
    } else if (m.echo) {
      await trx
        .updateTable("inboxConversation")
        .set({ attendedBy: "Person" })
        .where("id", "=", conversationId)
        .where("companyId", "=", companyId)
        .execute();
    }

    // Noise: the answer to a survey neither reopens the ticket nor starts its clock,
    // but does extend lastInboundAt so the thank-you can still leave inside 24h.
    const answer = m.echo ? null : surveyAnswer(m.replyOptionId);
    const isSurvey = answer?.conversationId === conversationId;
    const surveyRecorded =
      isSurvey &&
      !!(await trx
        .updateTable("inboxConversation")
        .set({
          surveyScore: answer.score,
          lastInboundAt: sql<string>`greatest(coalesce("lastInboundAt", ${receivedAt}::timestamptz), ${receivedAt}::timestamptz)`
        })
        .where("id", "=", conversationId)
        .where("companyId", "=", companyId)
        .where("surveyScore", "is", null)
        .returning("id")
        .executeTakeFirst());

    const inserted = await trx
      .insertInto("inboxMessage")
      .values({
        companyId,
        conversationId,
        direction: m.echo ? "Outbound" : "Inbound",
        externalId: m.mid,
        dedupeKey,
        fromAddress: m.echo ? m.accountId : m.contactId,
        fromName: m.echo ? null : (open?.contactName ?? null),
        toAddresses: [m.echo ? m.contactId : m.accountId],
        mailboxes: [m.accountId],
        bodyText: m.body,
        replyOptionId: m.replyOptionId,
        isNoise: isSurvey,
        receivedAt,
        createdBy: "system"
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    const thanks = surveyRecorded
      ? await trx
          .insertInto("inboxMessage")
          .values({
            companyId,
            conversationId,
            direction: "Outbound",
            dedupeKey: `survey-thanks:${m.mid}`,
            sendToken: `survey-thanks:${m.mid}`,
            toAddresses: [m.contactId],
            bodyText: SURVEY_THANKS,
            byAgent: true,
            deliveryStatus: "Scheduled",
            sendAt: sql<string>`now()`,
            createdBy: "system"
          })
          .returning("id")
          .executeTakeFirstOrThrow()
      : null;

    const rows =
      m.files.length > 0
        ? await trx
            .insertInto("inboxAttachment")
            .values(
              m.files.map((f) => ({
                companyId,
                messageId: inserted.id,
                name: f.name,
                contentType: f.contentType,
                createdBy: "system"
              }))
            )
            .returning("id")
            .execute()
        : [];
    return {
      status: "created",
      conversationId,
      messageId: inserted.id,
      needsName: !open?.contactName,
      isSurvey,
      thanksId: thanks?.id ?? null,
      files: m.files.flatMap((f, n) => {
        const rowId = rows[n]?.id;
        return rowId
          ? [
              {
                rowId,
                // Two files of one message never share a storage name.
                fileName: safeFileName(n === 0 ? f.name : `${n + 1}-${f.name}`),
                contentType: f.contentType,
                url: f.url
              }
            ]
          : [];
      })
    };
  });
}

/**
 * Fetches one file from Meta and stores it. Idempotent: the path is overwritten
 * and the row updated. A file past 25 MB, or not on Meta's servers, keeps its
 * row without a file.
 */
export async function storeSocialFile(
  db: Db,
  p: {
    companyId: string;
    conversationId: string;
    messageId: string;
    file: StoredFile;
  }
): Promise<"stored" | "too-large" | "refused"> {
  const got = await downloadMetaFile(p.file.url, MAX_INBOUND_ATTACHMENT_BYTES);
  if (got === "refused") return "refused";
  if (got === "too-large") return "too-large";
  const storagePath = attachmentStoragePath({
    companyId: p.companyId,
    conversationId: p.conversationId,
    messageId: p.messageId,
    fileName: p.file.fileName
  });
  const type = got.contentType?.split(";")[0]?.trim() || p.file.contentType;
  await uploadInboxFile(storagePath, got.bytes, type, p.companyId);
  await db
    .updateTable("inboxAttachment")
    .set({ storagePath, size: got.bytes.byteLength, contentType: type })
    .where("id", "=", p.file.rowId)
    .where("companyId", "=", p.companyId)
    .execute();
  return "stored";
}

/** The person's name, which the webhook does not carry. Best effort. */
export async function nameSocialContact(
  db: Db,
  companyId: string,
  conversationId: string,
  m: Item
): Promise<string | null> {
  const gateway = getGateway();
  if (!gateway) return null;
  const name = await gatewaySocialProfile(gateway, {
    channel: m.channel,
    accountId: m.accountId,
    contactId: m.contactId
  });
  if (!name) return null;
  await db
    .updateTable("inboxConversation")
    .set({ contactName: name })
    .where("id", "=", conversationId)
    .where("companyId", "=", companyId)
    .where("contactName", "is", null)
    .execute();
  return name;
}

/** One Instagram or Messenger message (the route sends one event per message, with the mid as its id). */
export const inboxSocialIngestFunction = inngest.createFunction(
  {
    id: "inbox-social-ingest",
    retries: 4,
    concurrency: { limit: 1, key: "event.data.companyId" }
  },
  { event: "carbon/inbox-social-ingest" },
  async ({ event, step }) => {
    const { companyId, item } = event.data;
    if (item.echo) await step.sleep("own-echo", ECHO_WAIT);

    const registered = await step.run("register", () =>
      registerSocialMessage(getJobDatabaseClient(), companyId, item)
    );
    if (registered.status !== "created") return registered;

    if (registered.needsName) {
      await step.run("name", () =>
        nameSocialContact(
          getJobDatabaseClient(),
          companyId,
          registered.conversationId,
          item
        )
      );
    }
    const files: string[] = [];
    for (const [n, file] of registered.files.entries()) {
      files.push(
        await step
          .run(`file-${n}`, () =>
            storeSocialFile(getJobDatabaseClient(), {
              companyId,
              conversationId: registered.conversationId,
              messageId: registered.messageId,
              file
            })
          )
          // The message is kept for a file that cannot be had.
          .catch((error) => {
            log.warning("File of a social message not stored", {
              companyId,
              messageId: registered.messageId,
              error
            });
            return "failed";
          })
      );
    }
    if (item.echo) return { ...registered, files };
    if (registered.isSurvey) {
      if (registered.thanksId)
        await step.sendEvent("thanks", {
          id: registered.thanksId,
          name: "carbon/inbox-send",
          data: { companyId, messageId: registered.thanksId }
        });
      return { ...registered, files };
    }
    if (files.includes("stored")) {
      await step
        .run("transcribe", () =>
          transcribeMessage(getJobDatabaseClient(), {
            companyId,
            messageId: registered.messageId
          })
        )
        .catch((error) => {
          log.warning("Voice note left without text", {
            companyId,
            messageId: registered.messageId,
            error
          });
        });
    }
    await step.sendEvent("inbox-ai", chatFollowUps(companyId, registered));
    return {
      status: registered.status,
      messageId: registered.messageId,
      files
    };
  }
);
