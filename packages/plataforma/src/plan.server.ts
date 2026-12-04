// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { noop, returnTrue } from "./_inert";

export const companyHasFeature = returnTrue;
export const hasIntegrationEarlyAccess = returnTrue;
export function getPlan(..._args: any[]): Promise<string> {
  return Promise.resolve("BUSINESS");
}
export const requireFeature = noop;
