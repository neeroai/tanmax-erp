// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Instagram and Messenger: until when a reply may leave, what one reply becomes,
// and which links a customer's file may come from. Pure.

import { parseAbsolute } from "@internationalized/date";
import { whatsappMediaKind } from "./inbox-channels";

export type SocialChannel = "Instagram" | "Messenger";
export const SOCIAL_CHANNELS: readonly SocialChannel[] = [
  "Instagram",
  "Messenger"
];

export const isSocialChannel = (channel: string): channel is SocialChannel =>
  channel === "Instagram" || channel === "Messenger";

const OPEN_HOURS = 24;
const PERSON_HOURS = 24 * 7;
/** Meta's limits: Messenger counts characters, Instagram counts bytes. */
const MAX_TEXT = { Messenger: 2000, Instagram: 1000 } as const;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
const MAX_QUICK_REPLIES = 13;
const MAX_QUICK_TITLE = 20;

export const SOCIAL_CLOSED_MESSAGE =
  "Seven days passed since the customer's last message: Meta no longer allows a reply.";
export const SOCIAL_PERSON_ONLY_MESSAGE =
  "The 24 hour window is closed: only a person may reply.";

/** Free for 24 hours after the customer's last message, then only a person until day 7. */
export function socialWindow(
  lastInboundAt: string | null,
  now: string
): "open" | "person" | "closed" {
  if (!lastInboundAt) return "closed";
  const at = parseAbsolute(lastInboundAt, "UTC");
  const nowAt = parseAbsolute(now, "UTC");
  if (at.add({ hours: OPEN_HOURS }).compare(nowAt) > 0) return "open";
  return at.add({ hours: PERSON_HOURS }).compare(nowAt) > 0
    ? "person"
    : "closed";
}

function sizeOf(channel: SocialChannel, text: string): number {
  return channel === "Instagram"
    ? new TextEncoder().encode(text).length
    : text.length;
}

/** The text in parts that fit the channel, cut at a space when there is one. */
export function splitSocialText(
  channel: SocialChannel,
  text: string
): string[] {
  const max = MAX_TEXT[channel];
  const parts: string[] = [];
  let rest = text.trim();
  while (sizeOf(channel, rest) > max) {
    let taken = "";
    for (const character of rest) {
      if (sizeOf(channel, taken + character) > max) break;
      taken += character;
    }
    const space = Math.max(taken.lastIndexOf(" "), taken.lastIndexOf("\n"));
    const cut = space > 0 ? space : taken.length;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

type QuickReply = { content_type: "text"; title: string; payload: string };

/** The agent's WhatsApp buttons, list or link as text with quick replies. */
export function socialInteractive(
  interactive: Record<string, unknown>
): { text: string; quickReplies: QuickReply[] } | null {
  const i = interactive as {
    type?: string;
    body?: { text?: string };
    action?: {
      buttons?: { reply?: { id?: string; title?: string } }[];
      sections?: { rows?: { id?: string; title?: string }[] }[];
      parameters?: { url?: string };
    };
  };
  const text = i.body?.text?.trim();
  if (!text) return null;
  if (i.type === "cta_url") {
    const url = i.action?.parameters?.url;
    return { text: url ? `${text}\n${url}` : text, quickReplies: [] };
  }
  const choices =
    i.type === "list"
      ? (i.action?.sections ?? []).flatMap((s) => s.rows ?? [])
      : (i.action?.buttons ?? []).flatMap((b) => (b.reply ? [b.reply] : []));
  return {
    text,
    quickReplies: choices
      .filter((c) => c.id && c.title)
      .slice(0, MAX_QUICK_REPLIES)
      .map((c) => ({
        content_type: "text" as const,
        title: (c.title as string).slice(0, MAX_QUICK_TITLE),
        payload: c.id as string
      }))
  };
}

export type SocialSend =
  | { type: "text"; text: string; quickReplies: QuickReply[] }
  | {
      type: "file";
      kind: "image" | "video" | "audio" | "file";
      /** index into the message's attachments */
      attachment: number;
    };

/**
 * The sends one reply takes: the text first (in parts when it is long), then
 * each file on its own. `asPerson` marks them as a person's reply, which Meta
 * asks for after 24 hours.
 */
export function planSocialSends(m: {
  channel: SocialChannel;
  body: string | null;
  interactive: Record<string, unknown> | null;
  attachments: {
    name: string;
    contentType: string | null;
    size: number | null;
  }[];
  byAgent: boolean;
  window: "open" | "person" | "closed";
}): { sends: SocialSend[]; asPerson: boolean } | { error: string } {
  if (m.window === "closed") return { error: SOCIAL_CLOSED_MESSAGE };
  if (m.window === "person" && m.byAgent) {
    return { error: SOCIAL_PERSON_ONLY_MESSAGE };
  }
  for (const a of m.attachments) {
    const mediaKind = whatsappMediaKind(a.contentType);
    const kind = mediaKind === "document" ? "file" : mediaKind;
    if (m.channel === "Instagram" && kind === "file") {
      return {
        error: `Instagram does not support file attachments (${a.name}).`
      };
    }
    if (kind === "image" && a.size !== null && a.size > MAX_IMAGE_BYTES) {
      return { error: `The image ${a.name} is over 8 MB.` };
    }
    if (kind !== "image" && a.size !== null && a.size > MAX_MEDIA_BYTES) {
      return { error: `The file ${a.name} is over 25 MB.` };
    }
  }
  const menu = m.interactive ? socialInteractive(m.interactive) : null;
  const parts = splitSocialText(m.channel, menu?.text ?? m.body ?? "");
  const sends: SocialSend[] = parts.map((text, n) => ({
    type: "text",
    text,
    quickReplies: n === parts.length - 1 ? (menu?.quickReplies ?? []) : []
  }));
  m.attachments.forEach((a, attachment) => {
    const kind = whatsappMediaKind(a.contentType);
    sends.push({
      type: "file",
      kind: kind === "document" ? "file" : kind,
      attachment
    });
  });
  return sends.length > 0
    ? { sends, asPerson: m.window === "person" }
    : { error: "The reply is empty." };
}

const FILE_HOSTS = ["fbcdn.net", "fbsbx.com", "cdninstagram.com"];

/** A customer's file is fetched only from Meta's own servers. */
export function isMetaFileUrl(url: string): boolean {
  try {
    const { protocol, hostname, port } = new URL(url);
    return (
      protocol === "https:" &&
      port === "" &&
      FILE_HOSTS.some((h) => hostname === h || hostname.endsWith(`.${h}`))
    );
  } catch {
    return false;
  }
}
