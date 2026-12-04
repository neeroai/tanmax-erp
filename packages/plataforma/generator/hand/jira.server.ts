// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyJiraWebhook({ signature, body, secret }: { signature: string | null; body: string; secret: string }): { ok: boolean; reason?: string } {
  if (typeof secret !== "string" || !secret || !signature || !/^sha256=[a-f\d]{64}$/i.test(signature) || !signature.startsWith("sha256=")) return { ok: false, reason: "invalid-signature" };
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature.slice(7), "hex");
  return timingSafeEqual(expected, actual) ? { ok: true } : { ok: false, reason: "invalid-signature" };
}
