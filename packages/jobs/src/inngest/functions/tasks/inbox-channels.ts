// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { parseAbsolute } from "@internationalized/date";

/**
 * The decisions of the Inbox channels, pure: what an incoming email is (noise,
 * which mailbox, which thread, who is the contact), what an outgoing reply
 * carries (threading headers, signature, attachments) and what WhatsApp allows
 * (the 24 h window, statuses). The jobs read and write; this file decides.
 */

export const MAX_INBOUND_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const MAX_OUTBOUND_ATTACHMENT_BYTES = 20 * 1024 * 1024;
/** References kept on a reply, newest last. */
export const MAX_REFERENCES = 20;
export const SIGNATURE_MAX_CHARS = 500;
export const WHATSAPP_WINDOW_HOURS = 24;
/** Meta's code for a message outside the 24 h window. */
export const WINDOW_CLOSED_META_CODE = 131047;
/** A reply still Scheduled this long after its sendAt lost its run. */
export const SWEEP_GRACE_MINUTES = 2;
/** The mark a reply carries so its copy coming back joins its row. */
export const SEND_TOKEN_HEADER = "X-Inbox-Message";

export const WINDOW_CLOSED_MESSAGE =
  "The 24-hour window is closed: the customer has not written in the last 24 hours, so only an approved template can be sent.";

// ─── Addresses and ids ─────────────────────────────────────────────────────

const EMAIL_RE = /[^\s<>"',;:]+@[^\s<>"',;:]+\.[^\s<>"',;:]+/;

/** The address inside `Name <a@b>`, lowercase, or null. */
export function emailAddress(raw: string | null | undefined): string | null {
  const match = (raw ?? "").match(EMAIL_RE);
  return match ? match[0].toLowerCase() : null;
}

/** The visible name of `Name <a@b>`, or null. */
export function displayName(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  const open = text.indexOf("<");
  if (open <= 0) return null;
  const name = text.slice(0, open).trim().replace(/^"|"$/g, "").trim();
  return name || null;
}

/** A Message-ID as stored and compared: no brackets, no spaces, lowercase. */
export function normalizeMessageId(
  id: string | null | undefined
): string | null {
  const clean = (id ?? "")
    .trim()
    .replace(/^<+|>+$/g, "")
    .trim()
    .toLowerCase();
  return clean || null;
}

/** `References` carries ids separated by spaces or line breaks. */
export function parseIdList(
  raw: string | string[] | null | undefined
): string[] {
  const text = Array.isArray(raw) ? raw.join(" ") : (raw ?? "");
  return (text.match(/<[^<>]+>/g) ?? text.split(/\s+/))
    .map((id) => normalizeMessageId(id))
    .filter((id): id is string => !!id);
}

/** Header names in lowercase; a repeated header joins with a space. */
export function normalizeHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const text = Array.isArray(value)
      ? value.join(" ")
      : value == null
        ? ""
        : String(value);
    const key = name.toLowerCase();
    out[key] = out[key] ? `${out[key]} ${text}` : text;
  }
  return out;
}

/** One key per message: its Message-ID, else the provider's email id. */
export function emailDedupeKey(
  messageId: string | null | undefined,
  emailId: string
): string {
  return normalizeMessageId(messageId) ?? `resend:${emailId}`;
}

// ─── Noise ─────────────────────────────────────────────────────────────────

const NOISE_SENDERS = [
  /^(no-?reply|noreply|do-?not-?reply|mailer-daemon|postmaster|bounce[s]?)[@+._-]/,
  /^(newsletter|marketing|notifications?|notificaciones?|alertas?|alerts?|avisos?)@/
];
const NOISE_SUBJECTS = [/^delivery status notification/i, /^undeliverable/i];
// Calendar invitations and replies (Google Calendar, Zoom): the subject names
// the time zone and the only attachments are calendar parts, so a person
// writing "Invitation: …" with a PDF is still a conversation.
const CALENDAR_SUBJECT =
  /^(invitaci[oó]n( actualizada)?|updated invitation|invitation|aceptad[oa]( con dudas)?|rechazad[oa]|accepted|tentatively accepted|declined|evento cancelado|cancel+ed event)( con nota)?:\s.*\(GMT[+-]\d/i;
// Gmail's forwarding confirmation is never noise: without it nobody can turn forwarding on.
const FORWARDING_CONFIRMATION = /^forwarding-noreply@google\.com$/;

export type NoiseInput = {
  from: string | null;
  subject: string | null;
  /** lowercase names, see normalizeHeaders */
  headers: Record<string, string>;
  attachments?: ReadonlyArray<{
    name: string | null;
    contentType: string | null;
  }>;
};

const isCalendarPart = (a: {
  name: string | null;
  contentType: string | null;
}) =>
  /^(text\/calendar|application\/ics)\b/i.test(a.contentType ?? "") ||
  /\.ics$/i.test(a.name ?? "");

/** Automatic mail (bounces, newsletters, calendar traffic) that is not a conversation. */
export function isNoiseEmail({
  from,
  subject,
  headers,
  attachments = []
}: NoiseInput): boolean {
  const sender = (from ?? "").toLowerCase();
  if (FORWARDING_CONFIRMATION.test(sender)) return false;
  const auto = (headers["auto-submitted"] ?? "").trim().toLowerCase();
  if (auto && auto !== "no") return true;
  if (/^(bulk|list|junk)$/i.test((headers.precedence ?? "").trim()))
    return true;
  if (headers["list-unsubscribe"]) return true;
  if (NOISE_SENDERS.some((re) => re.test(sender))) return true;
  const title = (subject ?? "").trim();
  if (
    CALENDAR_SUBJECT.test(title) &&
    attachments.length > 0 &&
    attachments.every(isCalendarPart)
  ) {
    return true;
  }
  return NOISE_SUBJECTS.some((re) => re.test(title));
}

// ─── Routing and threading ─────────────────────────────────────────────────

/**
 * The company mailbox a mail reached: the addresses the provider says it was
 * delivered to (a forward keeps the original `to`), else to and cc. Returns the
 * account's own spelling of its address, or null when no account matches.
 */
export function routeEmailAccount(
  mail: { receivedFor: string[]; to: string[]; cc: string[] },
  accountAddresses: string[]
): string | null {
  const candidates = mail.receivedFor.length
    ? mail.receivedFor
    : [...mail.to, ...mail.cc];
  const accounts = new Map(accountAddresses.map((a) => [a.toLowerCase(), a]));
  for (const candidate of candidates) {
    const address = emailAddress(candidate);
    if (address && accounts.has(address)) return accounts.get(address) ?? null;
  }
  return null;
}

export type EmailParties = {
  /** Outbound: a copy of mail the team sent from another mail client. */
  direction: "Inbound" | "Outbound";
  contactEmail: string | null;
  contactName: string | null;
};

/** Who wrote it and who the conversation is with. */
export function classifyEmailParties(mail: {
  from: string;
  to: string[];
  cc: string[];
  accountAddresses: string[];
  teamDomains: string[];
}): EmailParties {
  const domains = new Set(mail.teamDomains.map((d) => d.toLowerCase()));
  const own = new Set(mail.accountAddresses.map((a) => a.toLowerCase()));
  const isTeam = (address: string | null) =>
    !!address &&
    (own.has(address) ||
      domains.has(address.slice(address.lastIndexOf("@") + 1)));
  const sender = emailAddress(mail.from);
  if (!isTeam(sender)) {
    return {
      direction: "Inbound",
      contactEmail: sender,
      contactName: displayName(mail.from)
    };
  }
  const contact = [...mail.to, ...mail.cc].find(
    (a) => !isTeam(emailAddress(a))
  );
  return {
    direction: "Outbound",
    contactEmail: emailAddress(contact),
    contactName: displayName(contact)
  };
}

/** The ids to look for in stored messages, best first: In-Reply-To, then References newest to oldest. */
export function threadLookupIds(mail: {
  inReplyTo: string | null;
  references: string[];
}): string[] {
  const ids = [
    normalizeMessageId(mail.inReplyTo),
    ...[...mail.references].reverse().map((r) => normalizeMessageId(r))
  ].filter((id): id is string => !!id);
  return [...new Set(ids)];
}

/** The conversation of the best-ranked id a stored message answers to; null starts a new one. */
export function pickThreadConversation(
  lookupIds: string[],
  stored: ReadonlyArray<{ messageId: string | null; conversationId: string }>
): string | null {
  for (const id of lookupIds) {
    const hit = stored.find((m) => normalizeMessageId(m.messageId) === id);
    if (hit) return hit.conversationId;
  }
  return null;
}

// ─── Attachments ───────────────────────────────────────────────────────────

/** A file name that is safe as a storage object name. */
export function safeFileName(name: string): string {
  return name.replace(/[^\w.-]+/g, "_").slice(0, 120) || "attachment";
}

/** The Content-ID counts only when the HTML cites the part (`cid:`): then it is an inline image. */
export function citedContentId(
  contentId: string | null,
  html: string | null
): string | null {
  const id = normalizeMessageId(contentId);
  if (!id || !html) return null;
  return html.toLowerCase().includes(`cid:${id}`) ? id : null;
}

export type ListedAttachment = {
  id: string;
  filename: string | null;
  contentType: string | null;
  contentId: string | null;
  size: number | null;
};

export type PlannedAttachment = {
  sourceId: string;
  name: string;
  /** unique within the message, safe for a storage path */
  fileName: string;
  contentType: string | null;
  size: number | null;
  contentId: string | null;
  /** false: listed without a stored file (noise, or past the cap) */
  download: boolean;
};

/**
 * What to keep of a mail's attachments. Noise and files past 25 MB are listed
 * and not downloaded; two files with one name get distinct storage names.
 */
export function planInboundAttachments(
  listed: ReadonlyArray<ListedAttachment>,
  html: string | null,
  noise: boolean
): PlannedAttachment[] {
  const used = new Set<string>();
  return listed.map((a) => {
    const name = a.filename || "attachment";
    const base = safeFileName(name);
    let fileName = base;
    for (let n = 2; used.has(fileName); n += 1) {
      const dot = base.lastIndexOf(".");
      fileName =
        dot > 0
          ? `${base.slice(0, dot)}-${n}${base.slice(dot)}`
          : `${base}-${n}`;
    }
    used.add(fileName);
    return {
      sourceId: a.id,
      name,
      fileName,
      contentType: a.contentType,
      size: a.size,
      contentId: citedContentId(a.contentId, html),
      download: !noise && (a.size ?? 0) <= MAX_INBOUND_ATTACHMENT_BYTES
    };
  });
}

/** Where a message's file lives in the company's private bucket. */
export function attachmentStoragePath(p: {
  companyId: string;
  conversationId: string;
  messageId: string;
  fileName: string;
}): string {
  return `${p.companyId}/inbox/${p.conversationId}/${p.messageId}/${p.fileName}`;
}

/** Whether a reply's attachments together stay within 20 MB. */
export function outboundAttachmentsFit(sizes: number[]): boolean {
  return (
    sizes.reduce((sum, size) => sum + size, 0) <= MAX_OUTBOUND_ATTACHMENT_BYTES
  );
}

// ─── Reply composition ─────────────────────────────────────────────────────

/** `In-Reply-To` is the last prior message with a Message-ID; `References` its chain plus itself, deduped, last 20. */
export function buildThreadHeaders(
  previous: ReadonlyArray<{ messageId: string | null; referenceIds: string[] }>
): Record<string, string> {
  const last = previous.filter((p) => normalizeMessageId(p.messageId)).at(-1);
  const lastId = normalizeMessageId(last?.messageId);
  if (!last || !lastId) return {};
  const chain = [...last.referenceIds, lastId]
    .map((id) => normalizeMessageId(id))
    .filter((id): id is string => !!id);
  const references = [...new Set(chain)].slice(-MAX_REFERENCES);
  return {
    "In-Reply-To": `<${lastId}>`,
    References: references.map((id) => `<${id}>`).join(" ")
  };
}

export function replySubject(
  subject: string | null,
  conversationSubject: string | null
): string {
  const base = (subject ?? conversationSubject ?? "").trim();
  if (!base) return "Re: (no subject)";
  return /^re:/i.test(base) ? base : `Re: ${base}`;
}

/** The subject the person wrote goes as it is (a new mail, a forward); without one it is a reply's. */
export function outgoingSubject(
  subject: string | null,
  conversationSubject: string | null
): string {
  return subject?.trim() || replySubject(null, conversationSubject);
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** The plain-text twin of an HTML body, for a reply that was composed as HTML only. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\/\s*(p|div|li|tr|h[1-6])\s*>/gi, "\n\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The person's signature, capped, or null when there is none. */
export function cleanSignature(
  signature: string | null | undefined
): string | null {
  const text = (signature ?? "").trim().slice(0, SIGNATURE_MAX_CHARS).trim();
  return text || null;
}

/** The body with "\n\n--\n<signature>" at the foot. */
export function appendSignature(
  text: string,
  signature: string | null
): string {
  return signature ? `${text}\n\n--\n${signature}` : text;
}

/** The same foot on an HTML body. */
export function appendSignatureHtml(
  html: string,
  signature: string | null
): string {
  return signature
    ? `${html}<p>--<br>${escapeHtml(signature).replace(/\n/g, "<br>")}</p>`
    : html;
}

/** `"Company" <address>`, with the name quoted and free of line breaks. */
export function formatFromAddress(
  name: string | null,
  address: string
): string {
  const clean = (name ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/(["\\])/g, "\\$1")
    .trim();
  return clean ? `"${clean}" <${address}>` : address;
}

/** Addresses only, no repeats; Bcc always starts with the account itself, so the sent copy comes back to the inbox. */
export function recipientLists(m: {
  to: string[];
  cc: string[];
  bcc: string[];
  accountAddress: string;
}): { to: string[]; cc: string[]; bcc: string[] } {
  const unique = (list: string[]) => [
    ...new Set(list.map((a) => emailAddress(a)).filter((a): a is string => !!a))
  ];
  return {
    to: unique(m.to),
    cc: unique(m.cc),
    bcc: unique([m.accountAddress, ...m.bcc])
  };
}

// ─── Sending ───────────────────────────────────────────────────────────────

/** What to do with a refused or failed send: try again later, or record the failure. */
export function classifySendFailure(f: {
  status: number | null;
  metaCode: number | null;
}): "window-closed" | "retry" | "permanent" {
  if (f.metaCode === WINDOW_CLOSED_META_CODE) return "window-closed";
  if (f.status === null) return "retry"; // no answer at all
  if (f.status === 408 || f.status === 409 || f.status === 429) return "retry";
  return f.status >= 500 ? "retry" : "permanent";
}

/** A message's n-th send under one token: the first keeps the token, so a double click or a retry sends once. */
export function sendIdempotencyKey(token: string, index: number): string {
  return index === 0 ? token : `${token}:${index}`;
}

/** Whether the customer wrote in the last 24 h (both instants as ISO strings). */
export function isWhatsappWindowOpen(
  lastInboundAt: string | null,
  now: string
): boolean {
  if (!lastInboundAt) return false;
  const closesAt = parseAbsolute(lastInboundAt, "UTC").add({
    hours: WHATSAPP_WINDOW_HOURS
  });
  return closesAt.compare(parseAbsolute(now, "UTC")) > 0;
}

export type WhatsappMediaKind = "image" | "video" | "audio" | "document";

export function whatsappMediaKind(
  contentType: string | null
): WhatsappMediaKind {
  const type = (contentType ?? "").toLowerCase();
  if (type.startsWith("image/")) return "image";
  if (type.startsWith("video/")) return "video";
  if (type.startsWith("audio/")) return "audio";
  return "document";
}

export type WhatsappSend =
  | { type: "text"; text: string }
  | { type: "template"; name: string; language: string }
  | { type: "interactive"; interactive: object }
  | {
      type: "media";
      kind: WhatsappMediaKind;
      /** index into the message's attachments */
      attachment: number;
      caption: string | null;
    };

/**
 * The sends one reply takes. Inside the window: the text, or the media with the
 * text as the first one's caption (audio has no caption, so its text goes
 * first). Outside it only an approved template can go.
 */
export function planWhatsappSends(m: {
  body: string | null;
  attachmentTypes: Array<string | null>;
  template: { name: string; language: string } | null;
  /** Buttons, a list or a link; it replaces the text. */
  interactive?: object | null;
  windowOpen: boolean;
}): { sends: WhatsappSend[] } | { error: string } {
  if (!m.windowOpen) {
    return m.template
      ? { sends: [{ type: "template", ...m.template }] }
      : { error: WINDOW_CLOSED_MESSAGE };
  }
  if (m.interactive) {
    return { sends: [{ type: "interactive", interactive: m.interactive }] };
  }
  const body = m.body?.trim() || null;
  if (m.attachmentTypes.length === 0) {
    return body
      ? { sends: [{ type: "text", text: body }] }
      : { error: "The reply is empty." };
  }
  const sends: WhatsappSend[] = [];
  const firstKind = whatsappMediaKind(m.attachmentTypes[0] ?? null);
  if (body && firstKind === "audio") sends.push({ type: "text", text: body });
  m.attachmentTypes.forEach((contentType, attachment) => {
    const kind = whatsappMediaKind(contentType);
    sends.push({
      type: "media",
      kind,
      attachment,
      caption: attachment === 0 && body && kind !== "audio" ? body : null
    });
  });
  return { sends };
}

/**
 * What a WhatsApp status does to our row: sent, delivered and read mean it
 * left (Sent), failed means Failed with Meta's reason. `from` are the states
 * the row may be in for the change to apply: a Failed row is never revived.
 */
export function whatsappStatusUpdate(s: {
  status: string;
  errorCode: number | null;
  errorText: string | null;
}):
  | { deliveryStatus: "Sent"; error: null; from: ["Sending"] }
  | { deliveryStatus: "Failed"; error: string; from: ["Sending", "Sent"] }
  | null {
  if (s.status === "sent" || s.status === "delivered" || s.status === "read") {
    return { deliveryStatus: "Sent", error: null, from: ["Sending"] };
  }
  if (s.status === "failed") {
    const reason = [s.errorCode, s.errorText]
      .filter((x) => x !== null && x !== "")
      .join(" ");
    return {
      deliveryStatus: "Failed",
      error:
        s.errorCode === WINDOW_CLOSED_META_CODE
          ? WINDOW_CLOSED_MESSAGE
          : reason || "WhatsApp could not deliver the message",
      from: ["Sending", "Sent"]
    };
  }
  return null;
}
