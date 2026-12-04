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
  safeFileName,
  whatsappStatusUpdate
} from "./inbox-channels";
import {
  gatewayDownloadMedia,
  getGateway,
  uploadInboxFile
} from "./inbox-clients";
import { inboxFollowUps, lockInboxIngest } from "./inbox-email-ingest";
import { customerOfSender } from "./inbox-links";
import { transcribeMessage } from "./inbox-transcripts";

const log = getLogger("jobs", "inbox-whatsapp-ingest");

type Db = Kysely<KyselyDatabase>;
type Item = Events["carbon/inbox-whatsapp-ingest"]["data"]["item"];
type InboundMessage = Extract<Item, { kind: "message" }>;
type InboundStatus = Extract<Item, { kind: "status" }>;

export type WhatsappRegistration =
  | { status: "ignored" }
  | { status: "duplicate"; messageId: string }
  | {
      status: "created";
      conversationId: string;
      messageId: string;
      /** the customer tapped a survey button: only a thank-you follows */
      isSurvey: boolean;
      thanksId: string | null;
      attachment: {
        rowId: string;
        fileName: string;
        contentType: string | null;
      } | null;
    };

/**
 * Stores one customer message. The conversation is the one of this number and
 * this contact (account = phone_number_id, contactPhone = wa_id); the wamid is
 * the dedupe key, so a redelivered webhook stores nothing twice. Media gets its
 * row now (a message is never lost for a photo) and its file afterwards.
 */
export async function registerWhatsappMessage(
  db: Db,
  companyId: string,
  m: InboundMessage
): Promise<WhatsappRegistration> {
  const account = await db
    .selectFrom("inboxAccount")
    .select(["id", "agentEnabled"])
    .where("companyId", "=", companyId)
    .where("channel", "=", "WhatsApp")
    .where("address", "=", m.phoneNumberId)
    .where("active", "=", true)
    .executeTakeFirst();
  if (!account) {
    log.warning("WhatsApp webhook ignored: no active account for company", {
      companyId,
      phoneNumberId: m.phoneNumberId
    });
    return { status: "ignored" };
  }

  const dedupeKey = `wa:${m.wamid}`;
  const receivedAt = m.sentAt ?? datetime.timestamp();

  return db
    .transaction()
    .execute(async (trx): Promise<WhatsappRegistration> => {
      await lockInboxIngest(trx, companyId);

      const existing = await trx
        .selectFrom("inboxMessage")
        .select("id")
        .where("companyId", "=", companyId)
        .where((eb) =>
          eb.or([
            eb("dedupeKey", "=", dedupeKey),
            eb("externalId", "=", m.wamid)
          ])
        )
        .executeTakeFirst();
      if (existing) return { status: "duplicate", messageId: existing.id };

      const open = await trx
        .selectFrom("inboxConversation")
        .select(["id", "mergedIntoId", "contactName"])
        .where("companyId", "=", companyId)
        .where("channel", "=", "WhatsApp")
        .where("account", "=", m.phoneNumberId)
        .where("contactPhone", "=", m.waId)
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
            channel: "WhatsApp",
            account: m.phoneNumberId,
            contactPhone: m.waId,
            contactName: m.contactName,
            customerId: await customerOfSender(trx, companyId, {
              phone: m.waId
            }),
            assignee: settings?.defaultAssignee ?? null,
            attendedBy: account.agentEnabled ? "Agent" : "Person",
            origin: m.origin,
            lastMessageAt: receivedAt,
            createdBy: "system"
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        conversationId = created.id;
      } else if (!open?.contactName && m.contactName) {
        await trx
          .updateTable("inboxConversation")
          .set({ contactName: m.contactName })
          .where("id", "=", conversationId)
          .where("companyId", "=", companyId)
          .execute();
      }

      // Noise: the answer to a survey neither reopens the ticket nor starts its clock,
      // but does extend lastInboundAt so the thank-you can still leave inside 24h.
      const answer = surveyAnswer(m.replyOptionId ?? null);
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
          direction: "Inbound",
          externalId: m.wamid,
          dedupeKey,
          fromAddress: m.waId,
          fromName: m.contactName,
          toAddresses: [m.phoneNumberId],
          mailboxes: [m.phoneNumberId],
          bodyText: m.body,
          replyOptionId: m.replyOptionId ?? null,
          isNoise: isSurvey,
          receivedAt,
          createdBy: "system"
        })
        .onConflict((oc) => oc.columns(["companyId", "dedupeKey"]).doNothing())
        .returning("id")
        .executeTakeFirst();
      if (!inserted) {
        const winner = await trx
          .selectFrom("inboxMessage")
          .select("id")
          .where("companyId", "=", companyId)
          .where("dedupeKey", "=", dedupeKey)
          .executeTakeFirst();
        return { status: "duplicate", messageId: winner?.id ?? "" };
      }

      const thanks = surveyRecorded
        ? await trx
            .insertInto("inboxMessage")
            .values({
              companyId,
              conversationId,
              direction: "Outbound",
              dedupeKey: `survey-thanks:${m.wamid}`,
              sendToken: `survey-thanks:${m.wamid}`,
              toAddresses: [m.waId],
              bodyText: SURVEY_THANKS,
              byAgent: true,
              deliveryStatus: "Scheduled",
              sendAt: sql<string>`now()`,
              createdBy: "system"
            })
            .returning("id")
            .executeTakeFirstOrThrow()
        : null;

      let attachment: Extract<
        WhatsappRegistration,
        { status: "created" }
      >["attachment"] = null;
      if (m.media) {
        const fileName = safeFileName(m.media.fileName ?? m.type);
        const row = await trx
          .insertInto("inboxAttachment")
          .values({
            companyId,
            messageId: inserted.id,
            name: m.media.fileName ?? m.type,
            contentType: m.media.mimeType,
            createdBy: "system"
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        attachment = { rowId: row.id, fileName, contentType: m.media.mimeType };
      }
      return {
        status: "created",
        conversationId,
        messageId: inserted.id,
        isSurvey,
        thanksId: thanks?.id ?? null,
        attachment
      };
    });
}

/**
 * Fetches the customer's media through the gateway and stores it. Idempotent:
 * the path is overwritten and the row updated. A file past 25 MB keeps its row
 * without a file; a deployment with no gateway key keeps the row too.
 */
export async function storeWhatsappMedia(
  db: Db,
  p: {
    companyId: string;
    phoneNumberId: string;
    mediaId: string;
    conversationId: string;
    messageId: string;
    attachment: { rowId: string; fileName: string; contentType: string | null };
  }
): Promise<"stored" | "too-large" | "no-gateway"> {
  const gateway = getGateway();
  if (!gateway) {
    log.warning("WhatsApp media not stored: NEERO_API_KEY is not set", {
      companyId: p.companyId,
      messageId: p.messageId
    });
    return "no-gateway";
  }
  const downloaded = await gatewayDownloadMedia(
    gateway,
    p.mediaId,
    p.phoneNumberId,
    MAX_INBOUND_ATTACHMENT_BYTES
  );
  if (downloaded === "too-large") return "too-large";
  const { bytes, contentType } = downloaded;
  if (bytes.byteLength > MAX_INBOUND_ATTACHMENT_BYTES) {
    await db
      .updateTable("inboxAttachment")
      .set({ size: bytes.byteLength })
      .where("id", "=", p.attachment.rowId)
      .where("companyId", "=", p.companyId)
      .execute();
    return "too-large";
  }
  const storagePath = attachmentStoragePath({
    companyId: p.companyId,
    conversationId: p.conversationId,
    messageId: p.messageId,
    fileName: p.attachment.fileName
  });
  const type = contentType?.split(";")[0]?.trim() || p.attachment.contentType;
  await uploadInboxFile(storagePath, bytes, type, p.companyId);
  await db
    .updateTable("inboxAttachment")
    .set({ storagePath, size: bytes.byteLength, contentType: type })
    .where("id", "=", p.attachment.rowId)
    .where("companyId", "=", p.companyId)
    .execute();
  return "stored";
}

/**
 * A status of a message we sent: sent, delivered and read mean it left, failed
 * means it did not, with Meta's reason. Guarded by the states the change may
 * start from, so a Failed or Cancelled row is never revived. Returns "missing"
 * when no row has this wamid yet.
 */
export async function applyWhatsappStatus(
  db: Db,
  companyId: string,
  s: InboundStatus
): Promise<"updated" | "unchanged" | "ignored" | "missing"> {
  const update = whatsappStatusUpdate(s);
  if (!update) return "ignored";
  const matchesWamid = sql<boolean>`("externalId" = ${s.wamid} or ${s.wamid} = any("referenceIds"))`;
  const changed = await db
    .updateTable("inboxMessage")
    .set({
      deliveryStatus: update.deliveryStatus,
      deliveryError: update.error,
      updatedAt: datetime.timestamp()
    })
    .where("companyId", "=", companyId)
    .where(matchesWamid)
    .where("direction", "=", "Outbound")
    .where("deliveryStatus", "in", update.from)
    .returning("id")
    .executeTakeFirst();
  if (changed) return "updated";
  const known = await db
    .selectFrom("inboxMessage")
    .select("id")
    .where("companyId", "=", companyId)
    .where(matchesWamid)
    .executeTakeFirst();
  return known ? "unchanged" : "missing";
}

/** What follows a stored chat message: the classifier and the notice, plus the agent's turn. */
export function chatFollowUps(
  companyId: string,
  m: { conversationId: string; messageId: string }
) {
  return [
    ...inboxFollowUps(companyId, m),
    {
      id: `inbox-agent:${m.messageId}`,
      name: "carbon/inbox-agent" as const,
      data: {
        companyId,
        conversationId: m.conversationId,
        messageId: m.messageId
      }
    }
  ];
}

/**
 * One WhatsApp webhook item (the route sends one event per message and per
 * status, with the wamid as the event id). A failed status that arrives before
 * the send job wrote the wamid is retried, not lost.
 */
export const inboxWhatsappIngestFunction = inngest.createFunction(
  {
    id: "inbox-whatsapp-ingest",
    retries: 4,
    concurrency: { limit: 1, key: "event.data.companyId" }
  },
  { event: "carbon/inbox-whatsapp-ingest" },
  async ({ event, step }) => {
    const { companyId, item } = event.data;

    if (item.kind === "status") {
      const outcome = await step.run("status", async () => {
        const result = await applyWhatsappStatus(
          getJobDatabaseClient(),
          companyId,
          item
        );
        if (result === "missing" && item.status === "failed") {
          throw new Error(
            `No outbound message has the wamid ${item.wamid} yet`
          );
        }
        return result;
      });
      return { kind: "status", outcome };
    }

    const registered = await step.run("register", () =>
      registerWhatsappMessage(getJobDatabaseClient(), companyId, item)
    );
    if (registered.status !== "created") return registered;
    if (registered.isSurvey) {
      if (registered.thanksId)
        await step.sendEvent("thanks", {
          id: registered.thanksId,
          name: "carbon/inbox-send",
          data: { companyId, messageId: registered.thanksId }
        });
      return registered;
    }
    if (!registered.attachment || !item.media) {
      await step.sendEvent("inbox-ai", chatFollowUps(companyId, registered));
      return registered;
    }
    const { attachment } = registered;
    const mediaId = item.media.id;
    let media: "stored" | "too-large" | "no-gateway" | "failed";
    try {
      media = await step.run("media", () =>
        storeWhatsappMedia(getJobDatabaseClient(), {
          companyId,
          phoneNumberId: item.phoneNumberId,
          mediaId,
          conversationId: registered.conversationId,
          messageId: registered.messageId,
          attachment
        })
      );
    } catch (error) {
      log.warning("WhatsApp media could not be stored", {
        companyId,
        messageId: registered.messageId,
        mediaId,
        error
      });
      media = "failed";
    }
    // A note the model cannot read never stops the message: it goes on without text.
    if (media === "stored") {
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
      media
    };
  }
);
