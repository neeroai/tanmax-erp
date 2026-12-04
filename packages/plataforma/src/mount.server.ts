// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { readNull, returnNull } from "./_inert";

export const getMountIntegration = readNull;
export const describePublishForNotification = returnNull;
export const MOUNT_ENTITY_TYPES: string[] = [];
export const MOUNT_INTEGRATION_ID: string = "mount-integration-id";
export type MountEntityType = any;
export const markMountPublishFailed = returnNull;
export const runMountPublishBatch = returnNull;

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

// deuda: value chosen by Neero (owner approved 2026-12-01), no AGPL source; change it here.
// Inert in v1 today: MOUNT_ENTITY_TYPES is empty, so mount-publish.ts never enters the loop.
export const MOUNT_PUBLISH_MAX_BATCHES = 50;
