// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Events } from "@carbon/lib/events";
import { fromAbsolute } from "@internationalized/date";
import { z } from "zod";

/**
 * The Inbox webhook payloads and what the routes hand the ingest jobs. Pure
 * and import-light so the ERP routes can use them (no server-only imports).
 */

/** Resend's `email.received` event. Other event types pass the schema and are ignored by the route. */
export const inboxEmailWebhookSchema = z.object({
  type: z.string(),
  data: z.object({
    email_id: z.string().min(1),
    from: z.string(),
    to: z.array(z.string()).nullish(),
    cc: z.array(z.string()).nullish(),
    received_for: z.array(z.string()).nullish(),
    message_id: z.string().nullish(),
    subject: z.string().nullish()
  })
});

const metaMedia = z.object({
  id: z.string().optional(),
  mime_type: z.string().optional(),
  caption: z.string().optional(),
  filename: z.string().optional()
});

const metaMessage = z.object({
  id: z.string().optional(),
  from: z.string().optional(),
  from_user_id: z.string().optional(),
  timestamp: z.string().optional(),
  type: z.string().optional(),
  text: z.object({ body: z.string().optional() }).optional(),
  button: z
    .object({ text: z.string().optional(), payload: z.string().optional() })
    .optional(),
  interactive: z
    .object({
      button_reply: z
        .object({ id: z.string().optional(), title: z.string().optional() })
        .optional(),
      list_reply: z
        .object({ id: z.string().optional(), title: z.string().optional() })
        .optional(),
      nfm_reply: z
        .object({
          response_json: z.string().optional()
        })
        .optional()
    })
    .optional(),
  location: z
    .object({
      latitude: z.number().optional(),
      longitude: z.number().optional(),
      name: z.string().optional(),
      address: z.string().optional()
    })
    .optional(),
  reaction: z.object({ emoji: z.string().optional() }).optional(),
  contacts: z
    .array(
      z.object({
        name: z.object({ formatted_name: z.string().optional() }).optional()
      })
    )
    .optional(),
  image: metaMedia.optional(),
  video: metaMedia.optional(),
  audio: metaMedia.optional(),
  document: metaMedia.optional(),
  sticker: metaMedia.optional(),
  referral: z
    .object({
      source_type: z.string().optional(),
      source_url: z.string().optional(),
      source_id: z.string().optional(),
      headline: z.string().optional()
    })
    .optional()
});

const metaStatus = z.object({
  id: z.string().optional(),
  status: z.string().optional(),
  errors: z
    .array(
      z.object({
        code: z.number().optional(),
        title: z.string().optional(),
        message: z.string().optional()
      })
    )
    .optional()
});

/** Meta's webhook as the gateway forwards it. Anything but `whatsapp_business_account` is ignored by the route. */
export const inboxWhatsappWebhookSchema = z.object({
  object: z.string().optional(),
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              field: z.string().optional(),
              value: z
                .object({
                  metadata: z
                    .object({ phone_number_id: z.string().optional() })
                    .optional(),
                  contacts: z
                    .array(
                      z.object({
                        wa_id: z.string().optional(),
                        user_id: z.string().optional(),
                        profile: z
                          .object({ name: z.string().optional() })
                          .optional()
                      })
                    )
                    .optional(),
                  messages: z.array(metaMessage).optional(),
                  statuses: z.array(metaStatus).optional()
                })
                .optional()
            })
          )
          .optional()
      })
    )
    .optional()
});

export type InboxWhatsappWebhook = z.infer<typeof inboxWhatsappWebhookSchema>;
export type InboxWhatsappItem =
  Events["carbon/inbox-whatsapp-ingest"]["data"]["item"];

type MetaMessage = z.infer<typeof metaMessage>;

const MEDIA_TYPES = ["image", "video", "audio", "document", "sticker"] as const;
type MediaType = (typeof MEDIA_TYPES)[number];

const MEDIA_LABEL: Record<MediaType, string> = {
  image: "imagen",
  video: "video",
  audio: "audio",
  document: "documento",
  sticker: "sticker"
};

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "application/pdf": "pdf",
  "audio/ogg": "ogg",
  "video/mp4": "mp4"
};

/** Adds the extension the type implies when the name has none. */
export function fileNameWithExtension(
  name: string,
  contentType: string | null
): string {
  const extension =
    EXTENSIONS[contentType?.split(";")[0]?.trim().toLowerCase() ?? ""];
  return extension && !/\.[^./\\]+$/.test(name) ? `${name}.${extension}` : name;
}

const short = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 500) : null;

function summaryOfFlow(json: string | undefined): string | null {
  try {
    const summary = (JSON.parse(json ?? "{}") as { resumen?: unknown }).resumen;
    return typeof summary === "string" && summary.trim()
      ? summary.trim().slice(0, 1000)
      : null;
  } catch {
    return null;
  }
}

/** What a message reads as in the thread: its text, or one line for what is not text. */
export function whatsappBody(message: MetaMessage): string | null {
  switch (message.type) {
    case "text":
      return message.text?.body ?? null;
    case "button":
      return message.button?.text ?? null;
    case "interactive": {
      if (message.interactive?.nfm_reply) {
        const summary = summaryOfFlow(
          message.interactive.nfm_reply.response_json
        );
        return summary
          ? `Formulario de WhatsApp: ${summary}`
          : "Formulario de WhatsApp enviado";
      }
      return (
        message.interactive?.button_reply?.title ??
        message.interactive?.list_reply?.title ??
        null
      );
    }
    case "location": {
      const l = message.location;
      const place = [l?.name, l?.address].filter(Boolean).join(", ");
      return `Ubicación: ${place ? `${place} ` : ""}(${l?.latitude ?? "?"}, ${l?.longitude ?? "?"})`;
    }
    case "reaction":
      return `Reaccionó ${message.reaction?.emoji ?? ""}`.trim();
    case "contacts":
      return `Contacto compartido: ${message.contacts?.[0]?.name?.formatted_name ?? "sin nombre"}`;
    default: {
      const media = MEDIA_TYPES.find((t) => t === message.type);
      if (media) return message[media]?.caption ?? null;
      return `[Mensaje de WhatsApp no soportado: ${message.type ?? "sin tipo"}]`;
    }
  }
}

/** The id of the button or list row the customer tapped. */
function replyOptionOf(message: MetaMessage): string | null {
  const i = message.interactive;
  return (i?.button_reply?.id ?? i?.list_reply?.id)?.slice(0, 256) || null;
}

type InboxWhatsappMedia = {
  id: string;
  mimeType: string | null;
  fileName: string | null;
} | null;

function mediaOf(message: MetaMessage): InboxWhatsappMedia {
  const type = MEDIA_TYPES.find((t) => t === message.type);
  const media = type ? message[type] : undefined;
  if (!type || !media?.id) return null;
  const mimeType = media.mime_type ?? null;
  const base = media.filename || MEDIA_LABEL[type];
  const fileName =
    !media.filename &&
    mimeType?.split(";")[0]?.trim().toLowerCase() === "image/jpeg"
      ? `${base}.jpeg`
      : fileNameWithExtension(base, mimeType);
  return { id: media.id, mimeType, fileName };
}

function originOf(message: MetaMessage) {
  const r = message.referral;
  if (!r) return null;
  const origin = {
    source_type: short(r.source_type),
    source_url: short(r.source_url),
    source_id: short(r.source_id),
    headline: short(r.headline)
  };
  return origin.source_type || origin.source_url ? origin : null;
}

function isoOfSeconds(timestamp: string | undefined): string | null {
  return timestamp && /^\d+$/.test(timestamp)
    ? fromAbsolute(Number(timestamp) * 1000, "UTC").toAbsoluteString()
    : null;
}

/**
 * One item per message and per status of a webhook, in order. A message with
 * no id or no sender is dropped (there is nobody to answer); a status with no
 * id is dropped. The contact's address is the wa_id, else Meta's user id for a
 * person who hides their number.
 */
export function whatsappInboxItems(
  webhook: InboxWhatsappWebhook
): InboxWhatsappItem[] {
  const items: InboxWhatsappItem[] = [];
  for (const entry of webhook.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value;
      const phoneNumberId = value?.metadata?.phone_number_id;
      if (change.field !== "messages" || !value || !phoneNumberId) continue;
      const contact = value.contacts?.[0];
      for (const message of value.messages ?? []) {
        const waId =
          message.from ??
          message.from_user_id ??
          contact?.wa_id ??
          contact?.user_id;
        if (!message.id || !waId) continue;
        items.push({
          kind: "message",
          phoneNumberId,
          wamid: message.id,
          waId,
          contactName: contact?.profile?.name?.trim() || null,
          type: message.type ?? "unknown",
          body: whatsappBody(message),
          sentAt: isoOfSeconds(message.timestamp),
          media: mediaOf(message),
          ...(replyOptionOf(message)
            ? { replyOptionId: replyOptionOf(message) }
            : {}),
          origin: originOf(message)
        });
      }
      for (const status of value.statuses ?? []) {
        if (!status.id || !status.status) continue;
        const error = status.errors?.[0];
        items.push({
          kind: "status",
          phoneNumberId,
          wamid: status.id,
          status: status.status,
          errorCode: error?.code ?? null,
          errorText: error ? (error.title ?? error.message ?? null) : null
        });
      }
    }
  }
  return items;
}

/** The Inngest event id of one item: a redelivered webhook is the same run. */
export function whatsappItemEventId(item: InboxWhatsappItem): string {
  return item.kind === "message"
    ? `wa:${item.wamid}`
    : `wa:${item.wamid}:${item.status}`;
}
