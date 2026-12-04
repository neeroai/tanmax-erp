// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { UNAVAILABLE_MESSAGE, readNull, returnNull } from "./_inert";

export const createIssueSlackThread = returnNull;
export const getCarbonEmployeeFromSlackId = readNull;
export const getSlackWorkspace = readNull;
export class AmbiguousSlackWorkspaceError extends Error {
  [key: string]: any;
  constructor(message: string = UNAVAILABLE_MESSAGE, ..._rest: any[]) {
    super(message);
    this.name = "AmbiguousSlackWorkspaceError";
  }
}
export const createSlackWebClient = returnNull;
export const getSlackWorkspaceByTeamId = readNull;
export const getSlackUserIdByCarbonId = returnNull;
