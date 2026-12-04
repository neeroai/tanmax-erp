// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { returnFalse, returnTrue } from "./_inert";

export type GateSpec = any;
export const planMeetsRequirement = returnTrue;
export function resolveRequirement(_spec: any): any[] {
  return ["STARTER", "BUSINESS", "PARTNER"];
}
export function defaultUpgradeMessage(..._args: any[]): string {
  return "";
}
export const isIntegrationWhitelisted = returnTrue;
export const isIntegrationComingSoon = returnFalse;
export type Feature = any;
