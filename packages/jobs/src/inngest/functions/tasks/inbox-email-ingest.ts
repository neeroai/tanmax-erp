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
import {
  attachmentStoragePath,
  classifyEmailParties,
  emailAddress,
  emailDedupeKey,
  isNoiseEmail,
  MAX_INBOUND_ATTACHMENT_BYTES,
  normalizeHeaders,
  normalizeMessageId,
  parseIdList,
  pickThreadConversation,
  planInboundAttachments,
  routeEmailAccount,
  SEND_TOKEN_HEADER,
  threadLookupIds
} from "./inbox-channels";
import {
  downloadUrl,
  fetchReceivedEmail,
  listReceivedAttachments,
  uploadInboxFile
} from "./inbox-clients";
import { customerOfSender } from "./inbox-links";

const log = getLogger("jobs", "inbox-email-ingest");

type Db = Kysely<KyselyDatabase>;
type Mail = Events["carbon/inbox-email-ingest"]["data"];

export type EmailRegistration =
  | { status: "ignored"; reason: "no-account" }
  | {
      status: "duplicate" | "linked";
      conversationId: string;
      messageId: string;
    }
  | {
      status: "created";
      conversationId: string;
      messageId: string;
      attachments: Array<{
        rowId: string;
        sourceId: string;
        fileName: string;
        contentType: string | null;
        download: boolean;
      }>;
    };

/** After a message is stored: the AI reads it, and the assignee hears of a reply. */
export function inboxFollowUps(
  companyId: string,
  m: { conversationId: string; messageId: string }
) {
  return [
    {
      name: "carbon/inbox-classify" as const,
      data: {
        companyId,
        conversationId: m.conversationId,
        messageId: m.messageId
      }
    },
    {
      name: "carbon/inbox-notify" as const,
      data: {
        companyId,
        conversationId: m.conversationId,
        kind: "customerReplied" as const,
        messageId: m.messageId
      }
    }
  ];
}

/** One writer per company: thread resolution reads every stored message of it. */
export async function lockInboxIngest(
  trx: Db,
  companyId: string
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext(${`inboxIngest:${companyId}`}))`.execute(
    trx
  );
}

async function addMailbox(
  db: Db,
  companyId: string,
  messageId: string,
  mailbox: string
) {
  // One statement: two mailboxes adding at once never lose one.
  await sql`
    update "inboxMessage"
    set "mailboxes" = array(select distinct x from unnest("mailboxes" || ${mailbox}::text) x order by x)
    where "id" = ${messageId} and "companyId" = ${companyId}
  `.execute(db);
}

async function findExisting(
  db: Db,
  companyId: string,
  keys: string[],
  emailId: string
) {
  return db
    .selectFrom("inboxMessage")
    .select(["id", "conversationId"])
    .where("companyId", "=", companyId)
    .where((eb) =>
      eb.or([eb("dedupeKey", "in", keys), eb("externalId", "=", emailId)])
    )
    .limit(1)
    .executeTakeFirst();
}

/**
 * Stores one inbound mail: the same message again (a retry, a second mailbox)
 * only adds the mailbox; the copy of a reply we sent joins its row; any other
 * lands in the conversation its In-Reply-To / References name, or in a new one.
 */
export async function registerEmail(
  db: Db,
  mail: Mail
): Promise<EmailRegistration> {
  const { companyId, emailId } = mail;

  const accounts = await db
    .selectFrom("inboxAccount")
    .select("address")
    .where("companyId", "=", companyId)
    .where("channel", "=", "Email")
    .where("active", "=", true)
    .execute();
  const accountAddresses = accounts.map((a) => a.address);
  const mailbox = routeEmailAccount(mail, accountAddresses);
  if (!mailbox) return { status: "ignored", reason: "no-account" };

  const earlyKey = emailDedupeKey(mail.messageId, emailId);
  const early = await findExisting(db, companyId, [earlyKey], emailId);
  if (early) {
    await addMailbox(db, companyId, early.id, mailbox);
    return {
      status: "duplicate",
      conversationId: early.conversationId,
      messageId: early.id
    };
  }

  // Network before the transaction: the lock is held only for the writes.
  const email = await fetchReceivedEmail(emailId);
  const listed = await listReceivedAttachments(emailId);
  const headers = normalizeHeaders(email.headers);
  const messageId = normalizeMessageId(
    email.messageId ?? mail.messageId ?? headers["message-id"]
  );
  const dedupeKey = emailDedupeKey(messageId, emailId);
  const from = email.from || mail.from;
  const subject = email.subject ?? mail.subject;
  const noise = isNoiseEmail({
    from: emailAddress(from),
    subject,
    headers,
    attachments: listed.map((a) => ({
      name: a.filename,
      contentType: a.contentType
    }))
  });
  const settings = await db
    .selectFrom("inboxSettings")
    .select(["teamDomains", "defaultAssignee"])
    .where("companyId", "=", companyId)
    .executeTakeFirst();
  const parties = classifyEmailParties({
    from,
    to: email.to,
    cc: email.cc,
    accountAddresses,
    teamDomains: settings?.teamDomains ?? []
  });
  const inReplyTo = normalizeMessageId(headers["in-reply-to"]);
  const referenceIds = parseIdList(headers.references);
  const receivedAt = email.createdAt ?? datetime.timestamp();
  const plan = planInboundAttachments(listed, email.html, noise);
  const token = (headers[SEND_TOKEN_HEADER.toLowerCase()] ?? "").trim();

  return db.transaction().execute(async (trx): Promise<EmailRegistration> => {
    await lockInboxIngest(trx, companyId);

    // A retry that raced us, or a second mailbox of the same mail.
    const again = await findExisting(
      trx,
      companyId,
      [earlyKey, dedupeKey],
      emailId
    );
    if (again) {
      await addMailbox(trx, companyId, again.id, mailbox);
      return {
        status: "duplicate",
        conversationId: again.conversationId,
        messageId: again.id
      };
    }

    // The copy of a reply we sent: keep the real Message-ID on our row, add nothing.
    if (token && parties.direction === "Outbound") {
      const sent = await trx
        .selectFrom("inboxMessage")
        .select(["id", "conversationId"])
        .where("companyId", "=", companyId)
        .where("sendToken", "=", token)
        .where("direction", "=", "Outbound")
        .executeTakeFirst();
      if (sent) {
        if (messageId) {
          await trx
            .updateTable("inboxMessage")
            .set({ messageId, dedupeKey })
            .where("id", "=", sent.id)
            .where("companyId", "=", companyId)
            .execute();
        }
        await addMailbox(trx, companyId, sent.id, mailbox);
        return {
          status: "linked",
          conversationId: sent.conversationId,
          messageId: sent.id
        };
      }
    }

    let conversationId = await findConversation(
      trx,
      companyId,
      inReplyTo,
      referenceIds,
      messageId
    );
    if (!conversationId) {
      const created = await trx
        .insertInto("inboxConversation")
        .values({
          companyId,
          channel: "Email",
          account: mailbox,
          subject,
          contactEmail: parties.contactEmail,
          contactName: parties.contactName,
          customerId: noise
            ? null
            : await customerOfSender(trx, companyId, {
                email: parties.contactEmail
              }),
          isNoise: noise,
          assignee: settings?.defaultAssignee ?? null,
          lastMessageAt: receivedAt,
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      conversationId = created.id;
    }

    const inserted = await trx
      .insertInto("inboxMessage")
      .values({
        companyId,
        conversationId,
        direction: parties.direction,
        externalId: emailId,
        dedupeKey,
        messageId,
        inReplyTo,
        referenceIds,
        fromAddress: emailAddress(from),
        fromName: parties.direction === "Inbound" ? parties.contactName : null,
        toAddresses: email.to
          .map((a) => emailAddress(a))
          .filter((a): a is string => !!a),
        ccAddresses: email.cc
          .map((a) => emailAddress(a))
          .filter((a): a is string => !!a),
        mailboxes: [mailbox],
        subject,
        bodyText: email.text,
        bodyHtml: email.html,
        isNoise: noise,
        receivedAt,
        createdBy: "system"
      })
      .onConflict((oc) => oc.columns(["companyId", "dedupeKey"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    if (!inserted) {
      const winner = await findExisting(trx, companyId, [dedupeKey], emailId);
      return {
        status: "duplicate",
        conversationId,
        messageId: winner?.id ?? ""
      };
    }

    const attachments: Extract<
      EmailRegistration,
      { status: "created" }
    >["attachments"] = [];
    for (const a of plan) {
      const row = await trx
        .insertInto("inboxAttachment")
        .values({
          companyId,
          messageId: inserted.id,
          name: a.name,
          contentType: a.contentType,
          size: a.size,
          contentId: a.contentId,
          createdBy: "system"
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      attachments.push({
        rowId: row.id,
        sourceId: a.sourceId,
        fileName: a.fileName,
        contentType: a.contentType,
        download: a.download
      });
    }
    return {
      status: "created",
      conversationId,
      messageId: inserted.id,
      attachments
    };
  });
}

/**
 * The conversation a mail belongs to, by headers only (never the subject):
 * the stored messages it answers, best id first, else the stored messages that
 * already cite it (its reply arrived first). A merged conversation leads to the
 * one it was merged into.
 */
async function findConversation(
  trx: Db,
  companyId: string,
  inReplyTo: string | null,
  referenceIds: string[],
  messageId: string | null
): Promise<string | null> {
  const ids = threadLookupIds({ inReplyTo, references: referenceIds });
  let found: string | null = null;
  if (ids.length) {
    const stored = await trx
      .selectFrom("inboxMessage")
      .select(["messageId", "conversationId"])
      .where("companyId", "=", companyId)
      .where("messageId", "in", ids)
      .execute();
    found = pickThreadConversation(ids, stored);
  }
  if (!found && messageId) {
    const citing = await trx
      .selectFrom("inboxMessage")
      .select("conversationId")
      .where("companyId", "=", companyId)
      .where(
        sql<boolean>`("inReplyTo" = ${messageId} or ${messageId} = any("referenceIds"))`
      )
      .orderBy("receivedAt", "asc")
      .limit(1)
      .executeTakeFirst();
    found = citing?.conversationId ?? null;
  }
  if (!found) return null;
  const merged = await trx
    .selectFrom("inboxConversation")
    .select("mergedIntoId")
    .where("id", "=", found)
    .where("companyId", "=", companyId)
    .executeTakeFirst();
  return merged?.mergedIntoId ?? found;
}

/**
 * Downloads one attachment and stores it. Idempotent: the same path is
 * overwritten and the row is updated, so a retry leaves nothing twice. A file
 * past 25 MB (by the listing, or by its bytes) keeps its row without a file.
 */
export async function storeEmailAttachment(
  db: Db,
  p: {
    companyId: string;
    emailId: string;
    conversationId: string;
    messageId: string;
    attachment: Extract<
      EmailRegistration,
      { status: "created" }
    >["attachments"][number];
  }
): Promise<"stored" | "skipped" | "too-large" | "gone"> {
  const { attachment: a } = p;
  if (!a.download) return "skipped";
  // The download URLs expire: ask for fresh ones on every attempt.
  const listed = await listReceivedAttachments(p.emailId);
  const source = listed.find((l) => l.id === a.sourceId);
  if (!source) {
    log.warning("Inbound attachment no longer listed", {
      companyId: p.companyId,
      emailId: p.emailId,
      sourceId: a.sourceId
    });
    return "gone";
  }
  const bytes = await downloadUrl(
    source.downloadUrl,
    MAX_INBOUND_ATTACHMENT_BYTES
  );
  if (
    bytes === "too-large" ||
    bytes.byteLength > MAX_INBOUND_ATTACHMENT_BYTES
  ) {
    if (bytes !== "too-large") {
      await db
        .updateTable("inboxAttachment")
        .set({ size: bytes.byteLength })
        .where("id", "=", a.rowId)
        .where("companyId", "=", p.companyId)
        .execute();
    }
    return "too-large";
  }
  const storagePath = attachmentStoragePath({
    companyId: p.companyId,
    conversationId: p.conversationId,
    messageId: p.messageId,
    fileName: a.fileName
  });
  await uploadInboxFile(storagePath, bytes, a.contentType, p.companyId);
  await db
    .updateTable("inboxAttachment")
    .set({ storagePath, size: bytes.byteLength })
    .where("id", "=", a.rowId)
    .where("companyId", "=", p.companyId)
    .execute();
  return "stored";
}

/**
 * Resend's `email.received` for a company mailbox (the route sends it with the
 * email id as the event id, so a redelivery is one run). One run per company at
 * a time: threading reads across the whole inbox.
 */
export const inboxEmailIngestFunction = inngest.createFunction(
  {
    id: "inbox-email-ingest",
    retries: 4,
    concurrency: { limit: 1, key: "event.data.companyId" }
  },
  { event: "carbon/inbox-email-ingest" },
  async ({ event, step }) => {
    const mail = event.data;
    const registered = await step.run("register", () =>
      registerEmail(getJobDatabaseClient(), mail)
    );
    if (registered.status === "ignored") {
      log.info("Inbound email for no mailbox of the company", {
        companyId: mail.companyId,
        emailId: mail.emailId
      });
      return registered;
    }
    if (registered.status !== "created") return registered;

    const outcomes: string[] = [];
    for (const [index, attachment] of registered.attachments.entries()) {
      outcomes.push(
        await step.run(`attachment-${index}`, () =>
          storeEmailAttachment(getJobDatabaseClient(), {
            companyId: mail.companyId,
            emailId: mail.emailId,
            conversationId: registered.conversationId,
            messageId: registered.messageId,
            attachment
          })
        )
      );
    }
    await step.sendEvent(
      "inbox-ai",
      inboxFollowUps(mail.companyId, registered)
    );
    return {
      status: registered.status,
      conversationId: registered.conversationId,
      messageId: registered.messageId,
      attachments: outcomes
    };
  }
);
