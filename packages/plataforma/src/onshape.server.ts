// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readNull, returnFalse, writeUnavailable } from "./_inert";

export const isOnshapeOAuthIntegrationId = returnFalse;
export const loadOnshapeOAuthConfig = readNull;
export const patchOnshapeOAuthGrant = writeUnavailable;
export const patchOnshapeSettings = writeUnavailable;
export const beginOnshapeAuthorization = writeUnavailable;
export function readAssemblyProperties(..._args: any[]): Promise<any[]> {
  return Promise.resolve([]);
}
export function readPartProperties(
  ..._args: any[]
): Promise<Map<string, any[]>> {
  return Promise.resolve(new Map());
}
export const getConfiguredOnshapePanelOrigin = readNull;
