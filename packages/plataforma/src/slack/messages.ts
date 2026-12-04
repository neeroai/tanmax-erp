// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { returnEmptyString } from "../_inert";

export type DocumentType = any;
export const formatAssignmentUpdate = returnEmptyString;
export const formatDocumentCreated = returnEmptyString;
export const formatStatusUpdate = returnEmptyString;
export const formatTaskUpdate = returnEmptyString;
export type IssueAssignmentUpdate = any;
export type IssueStatusUpdate = any;
export type IssueTaskUpdate = any;
export type NonConformanceData = any;
