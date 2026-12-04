// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { returnNull } from "./_inert";

export const LEDGER_FAMILY_KEYS: string[] = [];
export type LedgerFamilyKey = any;
export const asCarbonOwnedSettings = returnNull;
export const applyLedgerDelegation = returnNull;
export type EffectivePostingSyncSettings = any;
export type IntegrationTopology = any;
export const buildIntegrationTopology = returnNull;

import type { SyncProviderCapabilities } from "./index";

export function resolveCapabilities(..._args: any[]): SyncProviderCapabilities {
  return {};
}
