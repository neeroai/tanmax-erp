// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { noop, returnEmptyArray, writeUnavailable } from "./_inert";

export const linkExistingIssue = writeUnavailable;
export const linkNewIssue = writeUnavailable;
export const deleteLinks = returnEmptyArray;
export const pushRecords = returnEmptyArray;
export const applyIssue = writeUnavailable;
export const ensureIssueSyncSubscriptions = noop;
export const unlinkDeletedIssue = writeUnavailable;
