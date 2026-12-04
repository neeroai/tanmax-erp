// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Five minutes: the window Svix's own library uses. */
export const SVIX_TOLERANCE_SECONDS = 300;

export type SvixHeaders = {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
};

/**
 * Resend signs its webhooks with Svix: HMAC-SHA256 of `id.timestamp.body` with
 * the base64 part of the secret (no `whsec_`), sent in `svix-signature` as a
 * space-separated list of `v1,<base64>`. Resend's SDK in this repo has no
 * `webhooks.verify`, so it is computed here. Constant-time comparison; any
 * missing piece is a refusal.
 */
export function verifySvixSignature(
  body: string,
  headers: SvixHeaders,
  secret: string,
  nowSeconds: number
): boolean {
  const { id, timestamp, signature } = headers;
  const key = secret.startsWith("whsec_") ? secret.slice(6) : secret;
  if (!id || !timestamp || !signature || !key) return false;
  if (!/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > SVIX_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = createHmac("sha256", Buffer.from(key, "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest();
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    if (version !== "v1" || !value) return false;
    const received = Buffer.from(value, "base64");
    return (
      received.length === expected.length && timingSafeEqual(received, expected)
    );
  });
}

/**
 * Meta signs each webhook with `x-hub-signature-256: sha256=<hex>`, the
 * HMAC-SHA256 of the bytes it sent with the app secret. The gateway forwards
 * the body byte for byte with the same header, so the raw text is what is
 * signed, never re-serialized JSON.
 */
export function verifyMetaSignature(
  body: string,
  header: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !header?.startsWith("sha256=")) return false;
  const hex = header.slice("sha256=".length);
  if (!/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(body, "utf8").digest();
  const received = Buffer.from(hex, "hex");
  return (
    received.length === expected.length && timingSafeEqual(received, expected)
  );
}
