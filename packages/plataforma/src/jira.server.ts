// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  readLoose,
  readNull,
  returnNull,
  unavailableClient,
  writeUnavailable
} from "./_inert";

export function getJiraClient(..._args: any[]): {
  listProjects: (...a: any[]) => Promise<any[]>;
  getIssueTypes: (...a: any[]) => Promise<any[]>;
  listProjectUsers: (...a: any[]) => Promise<any[]>;
  searchIssues: (...a: any[]) => Promise<any[]>;
  getRemoteLinks: (...a: any[]) => Promise<any[]>;
  createIssue: (...a: any[]) => Promise<any>;
  createRemoteLink: (...a: any[]) => Promise<any>;
  deleteRemoteLink: (...a: any[]) => Promise<any>;
  [key: string]: any;
} {
  return unavailableClient();
}
export const getJiraIssueFromExternalId = readNull;
export type TiptapDocument = any;
export const tiptapToAdf = returnNull;
export const unlinkActionFromJiraIssue = writeUnavailable;
export function getCompanyEmployees(..._args: any[]): Promise<any[]> {
  return Promise.resolve([]);
}
export const exchangeCodeForTokens = writeUnavailable;
export const getAccessibleResources = readLoose;

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyJiraWebhook({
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
    !/^sha256=[a-f\d]{64}$/i.test(signature) ||
    !signature.startsWith("sha256=")
  )
    return { ok: false, reason: "invalid-signature" };
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature.slice(7), "hex");
  return timingSafeEqual(expected, actual)
    ? { ok: true }
    : { ok: false, reason: "invalid-signature" };
}
