// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Events } from "@carbon/lib/events";
import { fromAbsolute } from "@internationalized/date";
import { z } from "zod";
import { fileNameWithExtension } from "./inbox-webhooks";

/**
 * The Instagram and Messenger webhook and what the route hands the ingest job.
 * Pure and import-light so the ERP route can use it (no server-only imports).
 */

/** The `metadata` on what this app sends: its echo is not a new message. */
export const OWN_ECHO_PREFIX = "inbox:";

const attachment = z.object({
  type: z.string().optional(),
  payload: z
    .object({
      url: z.string().optional(),
      title: z.string().optional()
    })
    .nullish()
});

const referral = z.object({
  source: z.string().optional(),
  type: z.string().optional(),
  ref: z.string().optional(),
  ad_id: z.union([z.string(), z.number()]).optional(),
  ads_context_data: z.object({ ad_title: z.string().optional() }).nullish()
});

const messaging = z.object({
  sender: z.object({ id: z.string() }).optional(),
  recipient: z.object({ id: z.string() }).optional(),
  /** milliseconds */
  timestamp: z.number().optional(),
  message: z
    .object({
      mid: z.string().optional(),
      text: z.string().optional(),
      is_echo: z.boolean().optional(),
      is_deleted: z.boolean().optional(),
      is_unsupported: z.boolean().optional(),
      metadata: z.string().optional(),
      quick_reply: z.object({ payload: z.string().optional() }).optional(),
      attachments: z.array(attachment).optional(),
      referral: referral.nullish()
    })
    .optional(),
  postback: z
    .object({
      mid: z.string().optional(),
      title: z.string().optional(),
      payload: z.string().optional(),
      referral: referral.nullish()
    })
    .optional(),
  referral: referral.nullish()
});

/** Meta's webhook as the gateway forwards it. Any other `object` is ignored by the route. */
export const inboxSocialWebhookSchema = z.object({
  object: z.string().optional(),
  entry: z
    .array(
      z.object({
        id: z.union([z.string(), z.number()]).optional(),
        messaging: z.array(messaging).optional()
      })
    )
    .optional()
});

export type InboxSocialWebhook = z.infer<typeof inboxSocialWebhookSchema>;
export type InboxSocialItem =
  Events["carbon/inbox-social-ingest"]["data"]["item"];

type Messaging = z.infer<typeof messaging>;
type Attachment = z.infer<typeof attachment>;

/** The channel of a webhook, or null when it is neither. */
export function socialChannel(
  object: string | undefined
): InboxSocialItem["channel"] | null {
  if (object === "instagram") return "Instagram";
  if (object === "page") return "Messenger";
  return null;
}

/** A file Meta holds: its name in the thread and the type its kind implies. */
const FILE_KINDS: Record<string, { name: string; contentType: string | null }> =
  {
    image: { name: "imagen", contentType: "image/jpeg" },
    video: { name: "video", contentType: "video/mp4" },
    audio: { name: "audio", contentType: null },
    file: { name: "documento", contentType: null },
    sticker: { name: "sticker", contentType: "image/png" }
  };

const short = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : null;

/** The file name in the link, when it has one a person can read. */
function nameInUrl(url: string): string | null {
  try {
    const last = new URL(url).pathname.split("/").at(-1) ?? "";
    const name = decodeURIComponent(last);
    return /^[^\\/]{1,100}\.[A-Za-z0-9]{2,5}$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

function filesOf(attachments: Attachment[]): InboxSocialItem["files"] {
  return attachments.flatMap((a) => {
    const kind = FILE_KINDS[a.type ?? ""];
    const url = a.payload?.url;
    if (!kind || !url) return [];
    return [
      {
        url,
        name:
          (a.type === "file" ? nameInUrl(url) : null) ??
          fileNameWithExtension(kind.name, kind.contentType),
        contentType: kind.contentType
      }
    ];
  });
}

/** What was shared and cannot be kept as a file reads as one line with its link. */
function sharedLines(attachments: Attachment[]): string[] {
  return attachments.flatMap((a) => {
    if (FILE_KINDS[a.type ?? ""]) {
      return a.payload?.url ? [] : ["[Archivo no disponible]"];
    }
    if (a.type === "ephemeral") return ["[Foto o video que desaparece]"];
    const what =
      a.type === "story_mention"
        ? "Mencionó tu cuenta en su historia"
        : `Compartió: ${short(a.payload?.title) ?? a.type ?? "contenido"}`;
    return [[what, short(a.payload?.url)].filter(Boolean).join(" ")];
  });
}

function bodyOf(m: NonNullable<Messaging["message"]>): string | null {
  const lines = [
    ...(m.text?.trim() ? [m.text] : []),
    ...sharedLines(m.attachments ?? []),
    ...(m.is_unsupported ? ["[Mensaje no soportado]"] : [])
  ];
  return lines.join("\n") || null;
}

function originOf(event: Messaging): InboxSocialItem["origin"] {
  const r =
    event.message?.referral ?? event.postback?.referral ?? event.referral;
  if (!r) return null;
  const origin = {
    source_type:
      short(r.source)?.toLowerCase() === "ads" ? "ad" : short(r.source),
    source_url: null,
    source_id: r.ad_id === undefined ? short(r.ref) : String(r.ad_id),
    headline: short(r.ads_context_data?.ad_title)
  };
  return origin.source_type ? origin : null;
}

const isoOfMillis = (ms: number | undefined): string | null =>
  ms && Number.isFinite(ms) ? fromAbsolute(ms, "UTC").toAbsoluteString() : null;

/**
 * One item per message, in order. Dropped: a message with no id or no person,
 * a deleted one, the echo of what this app sent, and the delivery, read and
 * reaction events (a reply stays Sent once Meta took it).
 */
export function socialInboxItems(
  webhook: InboxSocialWebhook
): InboxSocialItem[] {
  const channel = socialChannel(webhook.object);
  if (!channel) return [];
  const items: InboxSocialItem[] = [];
  for (const entry of webhook.entry ?? []) {
    if (entry.id === undefined) continue;
    const accountId = String(entry.id);
    for (const event of entry.messaging ?? []) {
      const { message, postback } = event;
      const sentAt = isoOfMillis(event.timestamp);
      if (message?.mid && !message.is_deleted) {
        const echo = message.is_echo === true;
        const contactId = echo ? event.recipient?.id : event.sender?.id;
        if (!contactId || contactId === accountId) continue;
        if (echo && message.metadata?.startsWith(OWN_ECHO_PREFIX)) continue;
        const body = bodyOf(message);
        const files = filesOf(message.attachments ?? []);
        if (!body && files.length === 0) continue;
        items.push({
          channel,
          accountId,
          contactId,
          mid: message.mid,
          echo,
          body,
          sentAt,
          files,
          replyOptionId: message.quick_reply?.payload?.slice(0, 256) || null,
          origin: echo ? null : originOf(event)
        });
      } else if (postback && event.sender?.id) {
        const contactId = event.sender.id;
        items.push({
          channel,
          accountId,
          contactId,
          mid: postback.mid ?? `postback:${contactId}:${event.timestamp ?? 0}`,
          echo: false,
          body: short(postback.title),
          sentAt,
          files: [],
          replyOptionId: postback.payload?.slice(0, 256) || null,
          origin: originOf(event)
        });
      }
    }
  }
  return items;
}

/** The Inngest event id of one item: a redelivered webhook is the same run. */
export const socialItemEventId = (item: InboxSocialItem): string =>
  `social:${item.mid}`;
