// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { noop, returnEmptyArray, writeUnavailable } from "./_inert";

export const projectRevenueSynthesizers = returnEmptyArray;
export const generateCostPlusItems = writeUnavailable;
export const requireProjectRevenueEntitlement = noop;
