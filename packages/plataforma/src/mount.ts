// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { returnFalse } from "./_inert";

export const MOUNT_PUBLISH_ACTION_IDS: Record<string, any> = {};
export type MountEntityType = any;
export const publishNeedsAttention = returnFalse;
export const MOUNT_INTEGRATION_ID: string = "mount-integration-id";

export type MountPublishIssue = {
  entityId: string;
  identifier?: string | null;
  reason: string;
};
export type MountPublishRecord = {
  requestId: string;
  status: "running" | "succeeded" | "failed" | string;
  at?: string | null;
  trigger?: string;
  error?: string;
  created: number;
  updated: number;
  more?: boolean;
  ambiguous: {
    entityId: string;
    identifier?: string | null;
    matches: number;
  }[];
  failed: MountPublishIssue[];
  warnings: string[];
  [key: string]: any;
};
export function parseMountPublishRecords(
  ..._args: any[]
): Record<string, MountPublishRecord | undefined> {
  return {};
}
