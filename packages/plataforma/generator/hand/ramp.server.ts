// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { createHmac, timingSafeEqual } from "node:crypto";
export type RampBillPayment = {
  details?: { transaction_ids?: string[] | null; [key: string]: any };
  [key: string]: any;
};
export type RampClient = {
  request<T = any>(...args: any[]): Promise<T>;
  listBills: (...args: any[]) => AsyncGenerator<any[], void, unknown>;
  [key: string]: any;
};

export function verifyRampWebhookSignature({ signature, body, secret }: { signature: string; body: string; secret: string }): boolean {
  if (!secret || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "base64");
  return actual.length === expected.length && actual.toString("base64") === signature && timingSafeEqual(expected, actual);
}
