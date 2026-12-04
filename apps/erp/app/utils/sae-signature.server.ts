// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac, timingSafeEqual } from "node:crypto";

/** Verify the company-bound NeeroSync signature over the unmodified bytes. */
export function verifySaeSignature({
  body,
  companyId,
  timestamp,
  signature,
  secret,
  nowSeconds
}: {
  body: Buffer;
  companyId: string;
  timestamp: string | null;
  signature: string | null;
  secret: string | null;
  nowSeconds: number;
}): boolean {
  if (
    !companyId ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signature ||
    !/^v1=[a-f0-9]{64}$/.test(signature) ||
    !secret ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(secret)
  )
    return false;
  const signedSeconds = Number(timestamp);
  if (
    !Number.isSafeInteger(nowSeconds) ||
    Math.abs(nowSeconds - signedSeconds) > 300
  )
    return false;
  const key = Buffer.from(secret, "base64");
  if (key.length < 32 || key.toString("base64") !== secret) return false;
  const expected = createHmac("sha256", key)
    .update(`${timestamp}.${companyId}.`)
    .update(body)
    .digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"));
}
