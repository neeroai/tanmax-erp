// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import {
  inertValue,
  looseValidator,
  returnEmptyArray,
  returnFalse,
  returnNull
} from "./_inert";

export type SyncedEntityType = any;
export const LinkSyncSchema: any = looseValidator();
export type LinkSyncSchema = any;
export const syncedEntities: any = inertValue();
export const syncedEntityParentId = returnNull;
export const isSyncedEntityType = returnFalse;
export const syncedEntityPermissions = returnEmptyArray;
