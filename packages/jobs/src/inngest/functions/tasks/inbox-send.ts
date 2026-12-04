// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { KyselyDatabase } from "@carbon/database/client";
import type { Events } from "@carbon/lib/events";
import { getLogger } from "@carbon/logger";
import { datetime } from "@carbon/utils";
import type { GetStepTools } from "inngest";
import { type Kysely, sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { OWN_ECHO_PREFIX } from "../../../inbox-social-webhooks";
import { inngest } from "../../client";
import {
  appendSignature,
  appendSignatureHtml,
  buildThreadHeaders,
  classifySendFailure,
  cleanSignature,
  formatFromAddress,
  htmlToText,
  isWhatsappWindowOpen,
  outboundAttachmentsFit,
  outgoingSubject,
  planWhatsappSends,
  recipientLists,
  SEND_TOKEN_HEADER,
  SWEEP_GRACE_MINUTES,
  sendIdempotencyKey,
  textToHtml,
  WINDOW_CLOSED_MESSAGE
} from "./inbox-channels";
import {
  downloadInboxFile,
  gatewaySend,
  gatewaySocialSend,
  gatewayUploadMedia,
  getGateway,
  type SendFailure,
  sendResendEmail,
  signedInboxUrl
} from "./inbox-clients";
import { isSocialChannel, planSocialSends, socialWindow } from "./inbox-social";

const log = getLogger("jobs", "inbox-send");

type Db = Kysely<KyselyDatabase>;
type SendEvent = Events["carbon/inbox-send"]["data"];

/** A send that cannot succeed by trying again: the message is marked Failed with this text. */
export type SendOutcome =
  | {
      ok: true;
      externalId: string;
      /** Meta's ids of the other parts, so their echoes are known as ours. */
      partIds?: string[];
    }
  | { ok: false; error: string };

const fail = (error: string): SendOutcome => ({ ok: false, error });

/** An instant column as an ISO string with a Z, whatever the driver does with timestamptz. */
const isoText = (column: string) =>
  sql<
    string | null
  >`to_char(${sql.ref(column)} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

type StepRunner = Pick<GetStepTools<typeof inngest>, "run">;

const runStep = async <T>(
  step: StepRunner | undefined,
  id: string,
  fn: () => Promise<T>
): Promise<T> => (step ? ((await step.run(id, fn)) as T) : fn());

function parseTemplate(raw: unknown): SendEvent["template"] {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as { name?: unknown; language?: unknown };
  return typeof obj.name === "string" && typeof obj.language === "string"
    ? { name: obj.name, language: obj.language }
    : undefined;
}

/**
 * Where a scheduled reply stands. Null when it is gone, was undone, was claimed
 * already or is not a reply this job sends.
 */
export async function loadScheduledSend(
  db: Db,
  companyId: string,
  messageId: string
): Promise<{ sendAt: string | null; template: SendEvent["template"] } | null> {
  const row = await db
    .selectFrom("inboxMessage as m")
    .innerJoin("inboxConversation as c", (join) =>
      join
        .onRef("c.id", "=", "m.conversationId")
        .onRef("c.companyId", "=", "m.companyId")
    )
    .select([
      isoText("m.sendAt").as("sendAt"),
      "m.template",
      "m.deliveryStatus",
      "m.direction",
      "c.channel"
    ])
    .where("m.id", "=", messageId)
    .where("m.companyId", "=", companyId)
    .executeTakeFirst();
  if (
    !row ||
    row.deliveryStatus !== "Scheduled" ||
    row.direction !== "Outbound" ||
    row.channel === "Internal"
  ) {
    return null;
  }
  return { sendAt: row.sendAt, template: parseTemplate(row.template) };
}

/**
 * Takes the reply in one statement: the row moves Scheduled → Sending only if it
 * is still Scheduled, so an undo and a claim can never both win and two runs
 * never both send. False means undone, or claimed by another run.
 */
export async function claimScheduledSend(
  db: Db,
  companyId: string,
  messageId: string
): Promise<boolean> {
  const claimed = await db
    .updateTable("inboxMessage")
    .set({ deliveryStatus: "Sending", updatedAt: datetime.timestamp() })
    .where("id", "=", messageId)
    .where("companyId", "=", companyId)
    .where("deliveryStatus", "=", "Scheduled")
    .returning("id")
    .executeTakeFirst();
  return !!claimed;
}

/** Sending → Sent (the database trigger then moves the clock and the cases). */
export async function markSent(
  db: Db,
  companyId: string,
  messageId: string,
  externalId: string,
  partIds: string[] = []
): Promise<boolean> {
  const moved = await db
    .updateTable("inboxMessage")
    .set({
      deliveryStatus: "Sent",
      deliveryError: null,
      externalId,
      ...(partIds.length > 0 ? { referenceIds: partIds } : {}),
      updatedAt: datetime.timestamp()
    })
    .where("id", "=", messageId)
    .where("companyId", "=", companyId)
    .where("deliveryStatus", "=", "Sending")
    .returning("id")
    .executeTakeFirst();
  return !!moved;
}

/** Sending (or a Scheduled one that never started) → Failed, with the reason the sender reads. */
export async function markFailed(
  db: Db,
  companyId: string,
  messageId: string,
  error: string
): Promise<boolean> {
  const moved = await db
    .updateTable("inboxMessage")
    .set({
      deliveryStatus: "Failed",
      deliveryError: error.slice(0, 1000),
      updatedAt: datetime.timestamp()
    })
    .where("id", "=", messageId)
    .where("companyId", "=", companyId)
    .where("deliveryStatus", "in", ["Scheduled", "Sending"])
    .returning("id")
    .executeTakeFirst();
  return !!moved;
}

async function loadForSend(db: Db, companyId: string, messageId: string) {
  const message = await db
    .selectFrom("inboxMessage as m")
    .innerJoin("inboxConversation as c", (join) =>
      join
        .onRef("c.id", "=", "m.conversationId")
        .onRef("c.companyId", "=", "m.companyId")
    )
    .select([
      "m.id",
      "m.conversationId",
      "m.sentBy",
      "m.sendToken",
      "m.subject",
      "m.bodyText",
      "m.bodyHtml",
      "m.interactive",
      "m.toAddresses",
      "m.ccAddresses",
      "m.bccAddresses",
      "c.channel",
      "c.account",
      "c.subject as conversationSubject",
      "c.contactPhone",
      "c.contactExternalId",
      "m.byAgent",
      isoText("c.lastInboundAt").as("lastInboundAt")
    ])
    .where("m.id", "=", messageId)
    .where("m.companyId", "=", companyId)
    .executeTakeFirst();
  if (!message) return null;
  const attachments = await db
    .selectFrom("inboxAttachment")
    .select(["name", "contentType", "size", "storagePath"])
    .where("messageId", "=", messageId)
    .where("companyId", "=", companyId)
    .orderBy("createdAt", "asc")
    .orderBy("id", "asc")
    .execute();
  return { message, attachments };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof loadForSend>>>;

/** A refusal or failure of a provider call: a retry throws, anything else is the message's final state. */
function failureOutcome(f: SendFailure, partial?: string): SendOutcome {
  const kind = classifySendFailure(f);
  if (kind === "retry") throw new Error(`Send will be retried: ${f.message}`);
  const reason = kind === "window-closed" ? WINDOW_CLOSED_MESSAGE : f.message;
  return fail(partial ? `${reason} (${partial})` : reason);
}

async function sendEmailReply(
  db: Db,
  companyId: string,
  loaded: Loaded
): Promise<SendOutcome> {
  const { message: m, attachments } = loaded;

  const named = m.account
    ? await db
        .selectFrom("inboxAccount")
        .select("address")
        .where("companyId", "=", companyId)
        .where("channel", "=", "Email")
        .where("active", "=", true)
        .where(sql<boolean>`lower("address") = lower(${m.account})`)
        .executeTakeFirst()
    : undefined;
  const account =
    named ??
    (await db
      .selectFrom("inboxAccount")
      .select("address")
      .where("companyId", "=", companyId)
      .where("channel", "=", "Email")
      .where("active", "=", true)
      .where("isDefault", "=", true)
      .executeTakeFirst());
  if (!account) return fail("There is no active email account to send from.");

  const recipients = recipientLists({
    to: m.toAddresses,
    cc: m.ccAddresses,
    bcc: m.bccAddresses,
    accountAddress: account.address
  });
  if (recipients.to.length === 0) return fail("The reply has no recipient.");
  const body = (
    m.bodyText ?? (m.bodyHtml ? htmlToText(m.bodyHtml) : "")
  ).trim();
  if (!body) return fail("The reply is empty.");

  const declared = attachments
    .map((a) => a.size)
    .filter((s): s is number => s !== null);
  if (!outboundAttachmentsFit(declared))
    return fail("The attachments are over 20 MB.");
  const files: Array<{ filename: string; content: string }> = [];
  let total = 0;
  for (const a of attachments) {
    if (!a.storagePath)
      return fail(`The attachment ${a.name} has no stored file.`);
    const bytes = await downloadInboxFile(a.storagePath, companyId);
    total += bytes.byteLength;
    if (!outboundAttachmentsFit([total]))
      return fail("The attachments are over 20 MB.");
    files.push({
      filename: a.name,
      content: Buffer.from(bytes).toString("base64")
    });
  }

  const [company, signatureRow, previous] = await Promise.all([
    db
      .selectFrom("company")
      .select("name")
      .where("id", "=", companyId)
      .executeTakeFirst(),
    m.sentBy
      ? db
          .selectFrom("inboxSignature")
          .select("signature")
          .where("userId", "=", m.sentBy)
          .where("companyId", "=", companyId)
          .executeTakeFirst()
      : undefined,
    db
      .selectFrom("inboxMessage")
      .select(["messageId", "referenceIds"])
      .where("conversationId", "=", m.conversationId)
      .where("companyId", "=", companyId)
      .where("id", "<>", m.id)
      .where("messageId", "is not", null)
      .where(
        sql<boolean>`"receivedAt" <= (select "receivedAt" from "inboxMessage" where "id" = ${m.id} and "companyId" = ${companyId})`
      )
      .orderBy("receivedAt", "asc")
      .execute()
  ]);
  const signature = cleanSignature(signatureRow?.signature);
  const token = m.sendToken ?? m.id;

  const sent = await sendResendEmail(
    {
      from: formatFromAddress(company?.name ?? null, account.address),
      to: recipients.to,
      cc: recipients.cc,
      bcc: recipients.bcc,
      subject: outgoingSubject(m.subject, m.conversationSubject),
      text: appendSignature(body, signature),
      html: appendSignatureHtml(m.bodyHtml ?? textToHtml(body), signature),
      headers: { ...buildThreadHeaders(previous), [SEND_TOKEN_HEADER]: token },
      attachments: files
    },
    token
  );
  return sent.ok ? { ok: true, externalId: sent.id } : failureOutcome(sent);
}

async function sendWhatsappReply(
  companyId: string,
  loaded: Loaded,
  template: SendEvent["template"],
  step?: StepRunner
): Promise<SendOutcome> {
  const { message: m, attachments } = loaded;
  const gateway = getGateway();
  if (!gateway) return fail("The WhatsApp gateway is not configured.");
  if (!m.account || !m.contactPhone) {
    return fail(
      "The conversation has no WhatsApp number or contact to answer."
    );
  }
  const phoneNumberId = m.account;
  const contactPhone = m.contactPhone;
  const plan = await runStep(step, "plan-whatsapp", async () =>
    planWhatsappSends({
      body: m.bodyText,
      attachmentTypes: attachments.map((a) => a.contentType),
      template: template ?? null,
      interactive: m.interactive as object | null,
      windowOpen: isWhatsappWindowOpen(m.lastInboundAt, datetime.timestamp())
    })
  );
  if ("error" in plan) return fail(plan.error);

  const token = m.sendToken ?? m.id;
  const wamids: string[] = [];
  for (const [index, send] of plan.sends.entries()) {
    const partial =
      index > 0
        ? `${index} of ${plan.sends.length} parts were sent`
        : undefined;
    let type: string;
    let payload: object;
    if (send.type === "text") {
      type = "text";
      payload = { text: { body: send.text } };
    } else if (send.type === "interactive") {
      type = "interactive";
      payload = { interactive: send.interactive };
    } else if (send.type === "template") {
      type = "template";
      payload = {
        template: { name: send.name, language: { code: send.language } }
      };
    } else {
      const file = attachments[send.attachment];
      if (!file?.storagePath) {
        return fail(
          `The attachment ${file?.name ?? send.attachment + 1} has no stored file.`
        );
      }
      const storagePath = file.storagePath;
      const uploaded = await runStep(
        step,
        `upload-media-${index}`,
        async () => {
          const res = await gatewayUploadMedia(gateway, {
            phoneNumberId,
            sourceUrl: await signedInboxUrl(storagePath, companyId),
            mimeType: file.contentType ?? "application/octet-stream"
          });
          if (!res.ok && classifySendFailure(res) === "retry") {
            throw new Error(`Upload will be retried: ${res.message}`);
          }
          return res;
        }
      );
      if (!uploaded.ok) return failureOutcome(uploaded, partial);
      type = send.kind;
      payload = {
        [send.kind]: {
          id: uploaded.mediaId,
          ...(send.caption ? { caption: send.caption } : {}),
          ...(send.kind === "document" ? { filename: file.name } : {})
        }
      };
    }
    const result = await runStep(step, `send-${index}`, async () => {
      const res = await gatewaySend(
        gateway,
        { phoneNumberId, to: contactPhone, type, payload },
        sendIdempotencyKey(token, index)
      );
      if (!res.ok && classifySendFailure(res) === "retry") {
        throw new Error(`Send will be retried: ${res.message}`);
      }
      return res;
    });
    if (!result.ok) return failureOutcome(result, partial);
    wamids.push(result.wamid);
  }
  const [externalId, ...partIds] = wamids;
  return externalId
    ? { ok: true, externalId, partIds }
    : fail("Nothing was sent.");
}

async function sendSocialReply(
  companyId: string,
  loaded: Loaded,
  channel: "Instagram" | "Messenger",
  step?: StepRunner
): Promise<SendOutcome> {
  const { message: m, attachments } = loaded;
  const gateway = getGateway();
  if (!gateway) return fail(`The ${channel} gateway is not configured.`);
  if (!m.account || !m.contactExternalId) {
    return fail(`The conversation has no ${channel} account or contact.`);
  }
  const accountId = m.account;
  const contactExternalId = m.contactExternalId;
  const plan = await runStep(step, "plan-social", async () =>
    planSocialSends({
      channel,
      body: m.bodyText,
      interactive: m.interactive as Record<string, unknown> | null,
      attachments,
      byAgent: m.byAgent,
      window: socialWindow(m.lastInboundAt, datetime.timestamp())
    })
  );
  if ("error" in plan) return fail(plan.error);

  const token = m.sendToken ?? m.id;
  const mids: string[] = [];
  for (const [index, send] of plan.sends.entries()) {
    const partial =
      index > 0
        ? `${index} of ${plan.sends.length} parts were sent`
        : undefined;
    // Comes back on the echo, which is then not a new message.
    const metadata = `${OWN_ECHO_PREFIX}${token}`;
    const file = send.type === "file" ? attachments[send.attachment] : null;
    if (send.type === "file" && !file?.storagePath) {
      return fail(
        `The attachment ${file?.name ?? send.attachment + 1} has no stored file.`
      );
    }
    const result = await runStep(step, `send-${index}`, async () => {
      const message =
        send.type === "text"
          ? {
              text: send.text,
              metadata,
              ...(send.quickReplies.length > 0
                ? { quick_replies: send.quickReplies }
                : {})
            }
          : {
              attachment: {
                type: send.kind,
                payload: {
                  url: await signedInboxUrl(
                    file?.storagePath as string,
                    companyId
                  )
                }
              },
              metadata
            };
      const res = await gatewaySocialSend(
        gateway,
        {
          channel,
          accountId,
          to: contactExternalId,
          asPerson: plan.asPerson,
          message
        },
        sendIdempotencyKey(token, index)
      );
      if (!res.ok && classifySendFailure(res) === "retry") {
        throw new Error(`Send will be retried: ${res.message}`);
      }
      return res;
    });
    if (!result.ok) return failureOutcome(result, partial);
    mids.push(result.mid);
  }
  const [externalId, ...partIds] = mids;
  return externalId
    ? { ok: true, externalId, partIds }
    : fail("Nothing was sent.");
}

/**
 * Sends a claimed reply by its conversation's channel. A transient failure
 * (no answer, 408/409/429/5xx) throws so Inngest retries the step; the
 * provider's idempotency key (the message's sendToken) makes the retry return
 * the first send. Anything else comes back as the message's final state.
 */
export async function sendClaimedMessage(
  db: Db,
  event: SendEvent,
  step?: StepRunner
): Promise<SendOutcome> {
  const loaded = await runStep(step, "load-send", () =>
    loadForSend(db, event.companyId, event.messageId)
  );
  if (!loaded) return fail("The message no longer exists.");
  const { channel } = loaded.message;
  if (channel === "Email") {
    return runStep(step, "send", () =>
      sendEmailReply(db, event.companyId, loaded)
    );
  }
  if (channel === "WhatsApp") {
    return sendWhatsappReply(event.companyId, loaded, event.template, step);
  }
  if (isSocialChannel(channel)) {
    return sendSocialReply(event.companyId, loaded, channel, step);
  }
  return fail(`A ${channel} conversation has nothing to send to.`);
}

/**
 * A reply waits its undo window, then leaves. Durable: the wait is an Inngest
 * sleep, not a timer in a request. The claim is one UPDATE, so an undo that
 * wins before it stops the run and a duplicate run stops at it.
 */
export const inboxSendFunction = inngest.createFunction(
  {
    id: "inbox-send",
    retries: 4,
    concurrency: { limit: 1, key: "event.data.messageId" },
    // Out of retries: the sender must see that the reply did not leave.
    onFailure: async ({ event, error }) => {
      const { companyId, messageId } = event.data.event.data;
      const moved = !!(await getJobDatabaseClient()
        .updateTable("inboxMessage")
        .set({
          deliveryStatus: "Failed",
          deliveryError: `The reply could not be sent: ${error.message}`.slice(
            0,
            1000
          ),
          updatedAt: datetime.timestamp()
        })
        .where("id", "=", messageId)
        .where("companyId", "=", companyId)
        .where("deliveryStatus", "=", "Sending")
        .where("externalId", "is", null)
        .returning("id")
        .executeTakeFirst());
      log.error("Inbox reply failed after retries", {
        companyId,
        messageId,
        moved
      });
    }
  },
  { event: "carbon/inbox-send" },
  async ({ event, step }) => {
    const data = event.data;

    const scheduled = await step.run("load", () =>
      loadScheduledSend(getJobDatabaseClient(), data.companyId, data.messageId)
    );
    if (!scheduled) return { status: "skipped" as const };

    if (scheduled.sendAt)
      await step.sleepUntil("undo-window", scheduled.sendAt);

    const claimed = await step.run("claim", () =>
      claimScheduledSend(getJobDatabaseClient(), data.companyId, data.messageId)
    );
    // Undone during the wait, or another run took it.
    if (!claimed) return { status: "not-claimed" as const };

    const sendPayload: SendEvent = {
      ...data,
      template: data.template ?? scheduled.template
    };

    const outcome = await sendClaimedMessage(
      getJobDatabaseClient(),
      sendPayload,
      step
    );

    await step.run("finish", async () => {
      const db = getJobDatabaseClient();
      return outcome.ok
        ? markSent(
            db,
            data.companyId,
            data.messageId,
            outcome.externalId,
            outcome.partIds
          )
        : markFailed(db, data.companyId, data.messageId, outcome.error);
    });
    return outcome.ok
      ? { status: "sent" as const }
      : { status: "failed" as const, error: outcome.error };
  }
);

/**
 * Crash recovery: a reply still Scheduled well after its sendAt lost its run
 * (the app inserted the row and died before it sent the event), and a Sending
 * row with no externalId after 10 minutes timed out before confirmation.
 */
export const inboxSendSweepFunction = inngest.createFunction(
  { id: "inbox-send-sweep", retries: 1 },
  { cron: "* * * * *" },
  async ({ step }) => {
    const timedOut = await step.run("timeout-sending", async () => {
      const db = getJobDatabaseClient();
      const stuck = await db
        .selectFrom("inboxMessage")
        .select(["id", "companyId"])
        .where("deliveryStatus", "=", "Sending")
        .where("externalId", "is", null)
        .where(sql<boolean>`"updatedAt" < now() - interval '10 minutes'`)
        .limit(100)
        .execute();
      if (stuck.length === 0) return 0;
      const companyIds = [...new Set(stuck.map((s) => s.companyId))];
      const updated = await db
        .updateTable("inboxMessage")
        .set({
          deliveryStatus: "Failed",
          deliveryError: "Send timed out before confirmation",
          updatedAt: datetime.timestamp()
        })
        .where("companyId", "in", companyIds)
        .where(
          "id",
          "in",
          stuck.map((s) => s.id)
        )
        .where("deliveryStatus", "=", "Sending")
        .where("externalId", "is", null)
        .where(sql<boolean>`"updatedAt" < now() - interval '10 minutes'`)
        .returning("id")
        .execute();
      return updated.length;
    });
    const lost = await step.run("find", () =>
      getJobDatabaseClient()
        .selectFrom("inboxMessage")
        .select(["id", "companyId"])
        .where("deliveryStatus", "=", "Scheduled")
        .where(
          sql<boolean>`"sendAt" < now() - make_interval(mins => ${SWEEP_GRACE_MINUTES})`
        )
        .orderBy("sendAt", "asc")
        .limit(200)
        .execute()
    );
    if (lost.length > 0) {
      const bucket = Math.trunc(Date.now() / 300_000);
      await step.sendEvent(
        "retrigger",
        lost.map((m) => ({
          id: `sweep:${m.id}:${bucket}`,
          name: "carbon/inbox-send" as const,
          data: { companyId: m.companyId, messageId: m.id }
        }))
      );
    }
    return { retriggered: lost.length, timedOut };
  }
);
