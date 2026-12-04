// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { noop, returnNull } from "./_inert";

export const notifyIssueCreated = returnNull;
export const notifyIssueStatusChanged = returnNull;
export const notifyTaskStatusChanged = returnNull;
export type CompanyIntegration = any;
export const notifyTaskAssigned = noop;
