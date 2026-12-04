// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  UNAVAILABLE_MESSAGE,
  readLoose,
  readNull,
  returnEmptyArray,
  returnFalse,
  returnNull,
  writeUnavailable
} from "../_inert";

export const disconnectConnection = writeUnavailable;
export const readConnection = readNull;
export const renameConnection = writeUnavailable;
export const connectionsHealthy = returnNull;
export const needsReconnect = returnFalse;
export const readConnections = readLoose;
export const connectionUsable = returnNull;
export const usableConnections = returnEmptyArray;
export class ConnectionAccountMismatchError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionAccountMismatchError";
  }
}
export class ConnectionAccountUnverifiedError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionAccountUnverifiedError";
  }
}
export class ConnectionNameTakenError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionNameTakenError";
  }
}
export class ConnectionWorkspaceTakenError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionWorkspaceTakenError";
  }
}
export const createConnection = writeUnavailable;
export const exchangeAuthorizationCode = writeUnavailable;
export type OAuth2RefreshConfig = any;
export class ConnectionRefreshTimeoutError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionRefreshTimeoutError";
  }
}
export class ConnectionRevokedError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionRevokedError";
  }
}
export class ConnectionSecretUnavailableError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "ConnectionSecretUnavailableError";
  }
}
export const resolveConnectionAuth = readNull;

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
    metadata && typeof metadata === "object"
      ? (metadata as { scopes?: unknown }).scopes
      : undefined;
  if (typeof recorded !== "string" || recorded.trim() === "") return [];
  const granted = new Set(recorded.split(/[\s,]+/).filter(Boolean));
  return required.filter((scope) => !granted.has(scope));
}

// deuda: value chosen by Neero (owner approved 2026-12-01), no AGPL source; change it here.
// Today only bounds the account-label fetch in integrations.connections.callback.ts; createConnection is inert in v1.
export const TOKEN_REQUEST_TIMEOUT_MS = 10_000;
