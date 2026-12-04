// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { getEnv } from "@carbon/env";
import { storage } from "@carbon/files";
import {
  type ListedAttachment,
  MAX_INBOUND_ATTACHMENT_BYTES
} from "./inbox-channels";
import { isMetaFileUrl, type SocialChannel } from "./inbox-social";

/**
 * What the Inbox jobs call outside the database: Resend (inbound mail and
 * replies), the WhatsApp gateway (api-neero) and the company's storage. Plain
 * `fetch`: the Resend SDK in this repo has neither the receiving API nor
 * idempotency keys.
 */

const RESEND_API = "https://api.resend.com";
const TIMEOUT_MS = 30_000;

/**
 * Reads a response body up to `maxBytes`. Checks `Content-Length` first, then
 * streams chunks so an oversized or lying upstream is aborted early.
 */
export async function readResponseBounded(
  res: Response,
  maxBytes: number
): Promise<Uint8Array | "too-large"> {
  const lengthHeader = res.headers.get("content-length");
  if (lengthHeader !== null) {
    const declared = Number(lengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body?.cancel();
      return "too-large";
    }
  }
  if (!res.body) {
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.byteLength > maxBytes ? "too-large" : bytes;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return "too-large";
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function resendKey(): string {
  const key = getEnv("RESEND_API_KEY");
  if (!key) throw new Error("RESEND_API_KEY is not set");
  return key;
}

async function resendGet<T>(path: string): Promise<T> {
  const res = await fetch(`${RESEND_API}${path}`, {
    headers: { authorization: `Bearer ${resendKey()}` },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (!res.ok)
    throw new Error(`Resend ${path.split("/")[1]} answered ${res.status}`);
  return (await res.json()) as T;
}

export type ReceivedEmail = {
  from: string;
  to: string[];
  cc: string[];
  subject: string | null;
  html: string | null;
  text: string | null;
  headers: Record<string, unknown>;
  messageId: string | null;
  createdAt: string | null;
};

/** The full inbound message; the webhook carries only metadata. Throws on any failure so the job retries. */
export async function fetchReceivedEmail(
  emailId: string
): Promise<ReceivedEmail> {
  const e = await resendGet<{
    from?: string;
    to?: string[] | null;
    cc?: string[] | null;
    subject?: string | null;
    html?: string | null;
    text?: string | null;
    headers?: Record<string, unknown> | null;
    message_id?: string | null;
    created_at?: string | null;
  }>(`/emails/receiving/${encodeURIComponent(emailId)}`);
  return {
    from: e.from ?? "",
    to: e.to ?? [],
    cc: e.cc ?? [],
    subject: e.subject ?? null,
    html: e.html ?? null,
    text: e.text ?? null,
    headers: e.headers ?? {},
    messageId: e.message_id ?? null,
    createdAt: e.created_at ?? null
  };
}

export type ReceivedAttachment = ListedAttachment & { downloadUrl: string };

/** The attachments of an inbound message, each with a download URL that expires. */
export async function listReceivedAttachments(
  emailId: string
): Promise<ReceivedAttachment[]> {
  const list = await resendGet<{
    data?: Array<{
      id: string;
      filename?: string | null;
      content_type?: string | null;
      content_id?: string | null;
      size?: number | null;
      download_url?: string | null;
    }>;
  }>(`/emails/receiving/${encodeURIComponent(emailId)}/attachments`);
  return (list.data ?? [])
    .filter((a) => !!a.download_url)
    .map((a) => ({
      id: a.id,
      filename: a.filename ?? null,
      contentType: a.content_type ?? null,
      contentId: a.content_id ?? null,
      size: a.size ?? null,
      downloadUrl: a.download_url as string
    }));
}

export async function downloadUrl(
  url: string,
  maxBytes = MAX_INBOUND_ATTACHMENT_BYTES
): Promise<Uint8Array | "too-large"> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS * 2) });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Download answered ${res.status}`);
  }
  return readResponseBounded(res, maxBytes);
}

export type SendFailure = {
  ok: false;
  status: number | null;
  metaCode: number | null;
  message: string;
};

export type OutgoingEmail = {
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
  attachments: Array<{ filename: string; content: string }>;
};

/** Sends through Resend. The idempotency key makes a retried send return the first one's id. */
export async function sendResendEmail(
  email: OutgoingEmail,
  idempotencyKey: string
): Promise<{ ok: true; id: string } | SendFailure> {
  const key = getEnv("RESEND_API_KEY");
  // Not a network failure: 401 keeps the sender from retrying it.
  if (!key) {
    return {
      ok: false,
      status: 401,
      metaCode: null,
      message: "The email service is not configured."
    };
  }
  let res: Response;
  try {
    res = await fetch(`${RESEND_API}/emails`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "idempotency-key": idempotencyKey
      },
      body: JSON.stringify({
        ...email,
        attachments: email.attachments.length ? email.attachments : undefined
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS * 2)
    });
  } catch (error) {
    return {
      ok: false,
      status: null,
      metaCode: null,
      message: errorText(error)
    };
  }
  const body = (await res.json().catch(() => null)) as {
    id?: string;
    message?: string;
  } | null;
  if (res.ok && body?.id) return { ok: true, id: body.id };
  return {
    ok: false,
    status: res.ok ? 502 : res.status,
    metaCode: null,
    message: body?.message || `Resend answered ${res.status}`
  };
}

// ─── WhatsApp gateway ──────────────────────────────────────────────────────

export type Gateway = { base: string; key: string };

/** The gateway's address and key, or null when this deployment has none. */
export function getGateway(): Gateway | null {
  const key = getEnv("NEERO_API_KEY")?.trim();
  if (!key) return null;
  const base = (
    getEnv("NEERO_API_URL")?.trim() || "https://api.neero.ai"
  ).replace(/\/$/, "");
  return { base, key };
}

async function gatewayFailure(res: Response): Promise<SendFailure> {
  const body = (await res.json().catch(() => null)) as {
    error?: { message?: string; metadata?: { metaCode?: unknown } };
  } | null;
  const code = Number(body?.error?.metadata?.metaCode);
  return {
    ok: false,
    status: res.status,
    metaCode: Number.isFinite(code) ? code : null,
    message:
      body?.error?.message || `The WhatsApp gateway answered ${res.status}`
  };
}

/** One message from the number `phoneNumberId` to the contact's wa_id. */
export async function gatewaySend(
  gateway: Gateway,
  message: { phoneNumberId: string; to: string; type: string; payload: object },
  idempotencyKey: string
): Promise<{ ok: true; wamid: string } | SendFailure> {
  let res: Response;
  try {
    res = await fetch(`${gateway.base}/api/send`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neero-api-key": gateway.key,
        "x-idempotency-key": idempotencyKey
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (error) {
    return {
      ok: false,
      status: null,
      metaCode: null,
      message: errorText(error)
    };
  }
  if (!res.ok) return gatewayFailure(res);
  const body = (await res.json().catch(() => null)) as {
    data?: { message_id?: string | null };
  } | null;
  const wamid = body?.data?.message_id;
  // A 200 with no id cannot be matched to Meta's later status: not sent.
  return wamid
    ? { ok: true, wamid }
    : {
        ok: false,
        status: 502,
        metaCode: null,
        message: "The WhatsApp gateway returned no message id"
      };
}

/** Read receipt and typing signal on a customer's message. Best effort: it never fails the turn. */
export async function gatewayMarkRead(
  gateway: Gateway,
  message: { phoneNumberId: string; messageId: string; typing: boolean }
): Promise<boolean> {
  try {
    const res = await fetch(`${gateway.base}/api/send/status`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neero-api-key": gateway.key
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(5_000)
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Uploads a file the gateway fetches from `sourceUrl` (https) and returns Meta's media id. */
export async function gatewayUploadMedia(
  gateway: Gateway,
  media: { phoneNumberId: string; sourceUrl: string; mimeType: string }
): Promise<{ ok: true; mediaId: string } | SendFailure> {
  let res: Response;
  try {
    res = await fetch(`${gateway.base}/api/send/media`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neero-api-key": gateway.key
      },
      body: JSON.stringify(media),
      signal: AbortSignal.timeout(55_000)
    });
  } catch (error) {
    return {
      ok: false,
      status: null,
      metaCode: null,
      message: errorText(error)
    };
  }
  if (!res.ok) return gatewayFailure(res);
  const body = (await res.json().catch(() => null)) as {
    data?: { media_id?: string | null };
  } | null;
  const mediaId = body?.data?.media_id;
  return mediaId
    ? { ok: true, mediaId }
    : {
        ok: false,
        status: 502,
        metaCode: null,
        message: "The WhatsApp gateway returned no media id"
      };
}

/** A customer's media by its Meta id. Throws on any failure so the job retries. */
export async function gatewayDownloadMedia(
  gateway: Gateway,
  mediaId: string,
  phoneNumberId: string,
  maxBytes = MAX_INBOUND_ATTACHMENT_BYTES
): Promise<{ bytes: Uint8Array; contentType: string | null } | "too-large"> {
  const res = await fetch(
    `${gateway.base}/api/send/media/${encodeURIComponent(mediaId)}?phoneNumberId=${encodeURIComponent(phoneNumberId)}`,
    {
      headers: { "x-neero-api-key": gateway.key },
      signal: AbortSignal.timeout(TIMEOUT_MS * 2)
    }
  );
  if (!res.ok) throw new Error((await gatewayFailure(res)).message);
  const bytes = await readResponseBounded(res, maxBytes);
  if (bytes === "too-large") return "too-large";
  return {
    bytes,
    contentType: res.headers.get("content-type")
  };
}

// ─── Instagram and Messenger, through the same gateway ─────────────────────

/** One message from the company's account to the person. `asPerson`: past 24 hours. */
export async function gatewaySocialSend(
  gateway: Gateway,
  message: {
    channel: SocialChannel;
    accountId: string;
    to: string;
    asPerson: boolean;
    message: object;
  },
  idempotencyKey: string
): Promise<{ ok: true; mid: string } | SendFailure> {
  const { asPerson, ...rest } = message;
  let res: Response;
  try {
    res = await fetch(`${gateway.base}/api/send/social`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-neero-api-key": gateway.key,
        "x-idempotency-key": idempotencyKey
      },
      body: JSON.stringify({
        ...rest,
        ...(asPerson
          ? { messagingType: "MESSAGE_TAG", tag: "HUMAN_AGENT" }
          : { messagingType: "RESPONSE" })
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS)
    });
  } catch (error) {
    return {
      ok: false,
      status: null,
      metaCode: null,
      message: errorText(error)
    };
  }
  if (!res.ok) return gatewayFailure(res);
  const body = (await res.json().catch(() => null)) as {
    data?: { message_id?: string | null };
  } | null;
  const mid = body?.data?.message_id;
  return mid
    ? { ok: true, mid }
    : {
        ok: false,
        status: 502,
        metaCode: null,
        message: "The gateway returned no message id"
      };
}

/** The person's name, or null. Best effort: it never fails the message. */
export async function gatewaySocialProfile(
  gateway: Gateway,
  who: { channel: SocialChannel; accountId: string; contactId: string }
): Promise<string | null> {
  try {
    const res = await fetch(
      `${gateway.base}/api/send/social/profile?${new URLSearchParams(who)}`,
      {
        headers: { "x-neero-api-key": gateway.key },
        signal: AbortSignal.timeout(5_000)
      }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { name?: string | null } };
    return body.data?.name?.trim().slice(0, 200) || null;
  } catch {
    return null;
  }
}

/**
 * A customer's file from Meta's servers, checked again at every redirect.
 * Throws on a failed download so the job retries.
 */
export async function downloadMetaFile(
  url: string,
  maxBytes: number
): Promise<
  { bytes: Uint8Array; contentType: string | null } | "refused" | "too-large"
> {
  let next = url;
  for (let hop = 0; hop < 4; hop += 1) {
    if (!isMetaFileUrl(next)) return "refused";
    const res = await fetch(next, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS * 2)
    });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      next = new URL(location, next).toString();
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Download answered ${res.status}`);
    }
    const bytes = await readResponseBounded(res, maxBytes);
    return bytes === "too-large"
      ? "too-large"
      : { bytes, contentType: res.headers.get("content-type") };
  }
  return "refused";
}

// ─── Storage ───────────────────────────────────────────────────────────────

export function companyIdForInboxPath(
  path: string,
  companyId?: string
): string {
  const resolved = companyId ?? path.split("/")[0];
  if (!resolved || !path.startsWith(`${resolved}/`)) {
    throw new Error(
      `Inbox storage path "${path}" is outside company "${companyId ?? resolved}"`
    );
  }
  return resolved;
}

export async function uploadInboxFile(
  path: string,
  bytes: Uint8Array,
  contentType: string | null,
  companyId?: string
): Promise<void> {
  const resolvedCompanyId = companyIdForInboxPath(path, companyId);
  const { error } = await storage(getCarbonServiceRole())
    .company(resolvedCompanyId)
    .upload(path, bytes, {
      upsert: true,
      contentType: contentType ?? "application/octet-stream"
    });
  if (error) throw new Error(`Storing ${path} failed: ${error.message}`);
}

export async function downloadInboxFile(
  path: string,
  companyId?: string
): Promise<Uint8Array> {
  const resolvedCompanyId = companyIdForInboxPath(path, companyId);
  const { data, error } = await storage(getCarbonServiceRole())
    .company(resolvedCompanyId)
    .download(path);
  if (error || !data) {
    throw new Error(`Reading ${path} failed: ${error?.message ?? "no data"}`);
  }
  return new Uint8Array(await data.arrayBuffer());
}

/** A link the gateway can fetch a stored file from. */
export async function signedInboxUrl(
  path: string,
  companyId?: string
): Promise<string> {
  const resolvedCompanyId = companyIdForInboxPath(path, companyId);
  const { data, error } = await storage(getCarbonServiceRole())
    .company(resolvedCompanyId)
    .createSignedUrl(path, 600);
  if (error || !data) {
    throw new Error(`Signing ${path} failed: ${error?.message ?? "no data"}`);
  }
  return data.signedUrl;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "No answer";
}
