// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { inertValue } from "../_inert";

export const sharedMailHeaders: any = inertValue();

export type CompanyMailRoute =
  | { route: "shared"; delivery?: { fromEmail?: string | null; [key: string]: any } | null }
  | { route: "unusable" }
  | { route: "own"; integration: { metadata: any; secretRef: any; updatedBy: any; [key: string]: any } };

export const Email = { id: "email" } as const;
export function picksCredentialFreeEmail(_id: string, _metadata: unknown) { return false; }

/** Only a company's explicit, active Resend selection replaces shared mail. */
export function companyMailRoute(integration: any, serverMailConfigured: boolean): CompanyMailRoute {
  if (integration?.active && integration.metadata?.provider === "resend") {
    if (!integration.secretRef || typeof integration.metadata.fromEmail !== "string" ||
        !integration.metadata.fromEmail.trim()) return { route: "unusable" };
    return { route: "own", integration };
  }
  return serverMailConfigured ? { route: "shared", delivery: null } : { route: "unusable" };
}
/** Resend SMTP: https://resend.com/changelog/smtp-service */
export function companyTransport(metadata: any):
  | { kind: "smtp"; host: string; port: number; secure: boolean; user: string; pass: string; fromEmail: string }
  | { kind: "gmail"; connectionId: string } {
  if (metadata?.provider !== "resend" || typeof metadata.apiKey !== "string" || !metadata.apiKey.trim() ||
      typeof metadata.fromEmail !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(metadata.fromEmail)) {
    throw new Error("The company's Resend settings are incomplete");
  }
  return { kind: "smtp", host: "smtp.resend.com", port: 465, secure: true,
    user: "resend", pass: metadata.apiKey, fromEmail: metadata.fromEmail };
}
