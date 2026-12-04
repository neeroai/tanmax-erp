// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: Modals/ApprovalDecision, the *.approval routes and decide* service
// functions (purchasing, quality, items), x+/settings+/approval-rules.*, and the
// AGPL schema (approvalRule, approvalRequest, approvalDocumentType).

import type { Database } from "@carbon/database";
import { z } from "zod";

export type ApprovalDocumentType =
  Database["public"]["Enums"]["approvalDocumentType"];

/** The types a company writes a rule for; the force-delete types are decided by Admins. */
export const approvalRuleDocumentTypes = [
  "purchaseOrder",
  "qualityDocument",
  "supplier",
  "changeOrder",
  "projectChangeRequest",
  "salesOrderSupply",
  "salesOrderProduction",
  "salesOrderDelivery",
  "salesOrderCancellation",
  "quoteDiscard",
  "serviceVisit"
] as const satisfies readonly ApprovalDocumentType[];

/** Approved by any Admin other than the requester, never by a rule. */
export const adminApprovedDocumentTypes = [
  "purchaseOrderForceDelete",
  "documentForceDelete"
] as const satisfies readonly ApprovalDocumentType[];

export const approvalDecisions = ["Approved", "Rejected"] as const;
export type ApprovalDecision = (typeof approvalDecisions)[number];

const emptyToUndefined = (value: unknown) =>
  value === "" || value === null ? undefined : value;

/** The decision modal's form: the request, Approved or Rejected, optional notes. */
export const approvalDecisionValidator = z.object({
  approvalRequestId: z
    .string()
    .min(1, { message: "Approval request is required" }),
  decision: z.enum(approvalDecisions),
  notes: z.preprocess(emptyToUndefined, z.string().trim().max(2000).optional())
});

/** Settings → Approval Rules: one rule of a document type, from a lower bound up to the next rule's. */
export const approvalRuleValidator = z
  .object({
    id: z.preprocess(emptyToUndefined, z.string().optional()),
    documentType: z.enum(approvalRuleDocumentTypes),
    enabled: z.preprocess(
      (value) => value === true || value === "on" || value === "true",
      z.boolean()
    ),
    approverGroupIds: z.preprocess(
      (value) =>
        value === undefined || value === ""
          ? []
          : Array.isArray(value)
            ? value
            : [value],
      z.array(z.string().min(1))
    ),
    defaultApproverId: z.preprocess(emptyToUndefined, z.string().optional()),
    lowerBoundAmount: z.preprocess(
      (value) =>
        value === "" || value === undefined || value === null
          ? 0
          : Number(value),
      z.number({ message: "Amount must be a number" }).finite().min(0, {
        message: "Amount cannot be negative"
      })
    )
  })
  .refine(
    (rule) => rule.approverGroupIds.length > 0 || !!rule.defaultApproverId,
    {
      message: "Name an approver or an approver group",
      path: ["defaultApproverId"]
    }
  );

/** What a document page shows about its approval. */
export type DocumentApprovalState = {
  /** An enabled rule covers the document type. */
  isRequired: boolean;
  /** The viewer may decide the pending request. */
  canApprove: boolean;
  pendingRequestId: string | null;
  pendingRequestedBy: string | null;
  lastDecision: {
    status: Database["public"]["Enums"]["approvalStatus"];
    decisionBy: string | null;
    decisionAt: string | null;
    /** The approver's decision notes (`approvalRequest.decisionNotes`). */
    notes: string | null;
  } | null;
};

export type ApprovalRequest = {
  id?: string;
  documentType: string;
  documentId: string | null;
  [key: string]: any;
};
