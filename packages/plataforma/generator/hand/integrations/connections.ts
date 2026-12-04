// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
export type IntegrationConnection = {
  id: string;
  name: string;
  status: "Active" | "Expired" | "Revoked";
  [key: string]: any;
};

/**
 * The required scopes a connection's recorded grant lacks
 * (.claude/rules/workflow-integrations.md, "Scope drift"). The grant is
 * `metadata.scopes`: comma-separated for Slack, spaces from the v2 backfill.
 * An unknown grant (no recorded scopes) is never flagged.
 */
export function missingScopes(
  connection: { metadata?: unknown } | null | undefined,
  required: readonly string[]
): string[] {
  const metadata = connection?.metadata;
  const recorded =
    metadata && typeof metadata === "object" ? (metadata as { scopes?: unknown }).scopes : undefined;
  if (typeof recorded !== "string" || recorded.trim() === "") return [];
  const granted = new Set(recorded.split(/[\s,]+/).filter(Boolean));
  return required.filter((scope) => !granted.has(scope));
}

// deuda: value chosen by Neero (owner approved 2026-12-01), no AGPL source; change it here.
// Today only bounds the account-label fetch in integrations.connections.callback.ts; createConnection is inert in v1.
export const TOKEN_REQUEST_TIMEOUT_MS = 10_000;
