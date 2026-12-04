// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readNull, unavailableClient, writeUnavailable } from "./_inert";

export function getLinearClient(..._args: any[]): {
  listTeams: (...a: any[]) => Promise<any[]>;
  listTeamMembers: (...a: any[]) => Promise<any[]>;
  listIssues: (...a: any[]) => Promise<any[]>;
  listRecentIssues: (...a: any[]) => Promise<any[]>;
  createIssue: (...a: any[]) => Promise<any>;
  createAttachmentLink: (...a: any[]) => Promise<any>;
  removeIssueLink: (...a: any[]) => Promise<any>;
  [key: string]: any;
} {
  return unavailableClient();
}
export const getLinearIssueFromExternalId = readNull;
export const unlinkActionFromLinearIssue = writeUnavailable;
export function getCompanyEmployees(..._args: any[]): Promise<any[]> {
  return Promise.resolve([]);
}

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyLinearWebhook({
  signature,
  body,
  secret
}: {
  signature: string | null;
  body: string;
  secret: string;
}): { ok: boolean; reason?: string } {
  if (
    typeof secret !== "string" ||
    !secret ||
    !signature ||
    !/^[a-f\d]{64}$/i.test(signature)
  )
    return { ok: false, reason: "invalid-signature" };
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "hex");
  if (!timingSafeEqual(expected, actual))
    return { ok: false, reason: "invalid-signature" };
  try {
    const timestamp: unknown = JSON.parse(body)?.webhookTimestamp;
    if (
      typeof timestamp !== "number" ||
      !Number.isFinite(timestamp) ||
      Math.abs(Date.now() - timestamp) > 60_000
    )
      return { ok: false, reason: "invalid-timestamp" };
  } catch {
    return { ok: false, reason: "invalid-timestamp" };
  }
  return { ok: true };
}
