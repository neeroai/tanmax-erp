// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: purchasing.server.ts requestSupplierApproval / decideSupplierApproval,
// quality.service.ts activateQualityDocuments, quality.server.ts decideQualityDocumentApproval
// and the Draft / Archived withdrawals, items.server.ts setChangeNoticeStatus /
// decideChangeNoticeApproval / deleteChangeNotice, change-notice+/delete.$id.tsx, and the
// $supplierId, quality-document+/$id and change-notice+/$id loaders. Amount-less
// document types: one rule each (approvals.server upsertApprovalRule).

import type { Database } from "@carbon/database";
import type { KyselyDatabase } from "@carbon/database/client";
import { datetime } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Kysely } from "kysely";
import type {
  ApprovalDecision,
  ApprovalDocumentType,
  DocumentApprovalState
} from "../approvals";
import {
  approveRequest,
  canApproveRequest,
  getApprovalRuleByAmount,
  getApproverUserIdsForRule,
  rejectRequest
} from "../approvals.server";

type Client = SupabaseClient<Database>;
type DecideCode = "not-found" | "forbidden" | "failed" | string;

/**
 * Open a request for each document without a pending one, under the type's
 * rule. `not-required`: no enabled rule; `failed`: a read or the insert failed
 * (nothing opened). `requested` lists the documents that got a new request,
 * `alreadyPending` those that already had one;
 * `approverIds` the rule's approvers, to notify.
 */
export async function openApprovalRequests(
  client: Client,
  args: {
    documentType: string;
    documentIds: string[];
    companyId: string;
    userId: string;
  }
): Promise<{
  status: "not-required" | "opened" | "failed";
  requested: string[];
  alreadyPending: string[];
  approverIds: string[];
}> {
  const { documentType, companyId, userId } = args;
  const documentIds = [...new Set(args.documentIds)];
  const rule = await getApprovalRuleByAmount(client, documentType, companyId);
  if (rule.error)
    return {
      status: "failed",
      requested: [],
      alreadyPending: [],
      approverIds: []
    };
  if (!rule.data)
    return {
      status: "not-required",
      requested: [],
      alreadyPending: [],
      approverIds: []
    };
  if (documentIds.length === 0)
    return {
      status: "opened",
      requested: [],
      alreadyPending: [],
      approverIds: []
    };

  const pending = await client
    .from("approvalRequest")
    .select("documentId")
    .eq("companyId", companyId)
    .eq("documentType", documentType as ApprovalDocumentType)
    .eq("status", "Pending")
    .in("documentId", documentIds);
  if (pending.error)
    return {
      status: "failed",
      requested: [],
      alreadyPending: [],
      approverIds: []
    };
  const waiting = new Set((pending.data ?? []).map((row) => row.documentId));
  const toOpen = documentIds.filter((id) => !waiting.has(id));

  if (toOpen.length > 0) {
    const inserted = await client
      .from("approvalRequest")
      .insert(
        toOpen.map((documentId) => ({
          documentType: documentType as ApprovalDocumentType,
          documentId,
          companyId,
          requestedBy: userId,
          createdBy: userId,
          status: "Pending" as const
        }))
      )
      .select("documentId");
    if (inserted.error)
      return {
        status: "failed",
        requested: [],
        alreadyPending: [],
        approverIds: []
      };
  }
  const approverIds = await getApproverUserIdsForRule(client, rule.data);
  return {
    status: "opened",
    requested: toOpen,
    alreadyPending: documentIds.filter((id) => waiting.has(id)),
    approverIds
  };
}

/**
 * Decide the document's pending request: it must be `approvalRequestId`, of
 * this document and company, and the user one of its approvers. Approving or
 * rejecting moves the document in the same transaction (approvals.server).
 */
export async function decideApprovalRequest(
  client: Client,
  pg: Kysely<KyselyDatabase>,
  args: {
    documentType: string;
    documentId: string;
    companyId: string;
    userId: string;
    approvalRequestId: string;
    decision: ApprovalDecision;
    notes?: string | null;
  }
): Promise<{
  error: { code: DecideCode; message: string } | null;
  requestedBy: string;
}> {
  const request = await client
    .from("approvalRequest")
    .select(
      "id, companyId, documentType, documentId, amount, requestedBy, status"
    )
    .eq("id", args.approvalRequestId)
    .maybeSingle();
  if (request.error) {
    return {
      error: { code: "failed", message: "Failed to read the approval request" },
      requestedBy: ""
    };
  }
  const row = request.data;
  if (
    !row ||
    row.companyId !== args.companyId ||
    row.documentType !== args.documentType ||
    row.documentId !== args.documentId ||
    row.status !== "Pending"
  ) {
    return {
      error: { code: "not-found", message: "Approval request not found" },
      requestedBy: ""
    };
  }
  if (!(await canApproveRequest(client, row, args.userId))) {
    return {
      error: {
        code: "forbidden",
        message: "You do not have permission to decide this request"
      },
      requestedBy: row.requestedBy
    };
  }
  const notes = args.notes || undefined;
  const decided =
    args.decision === "Approved"
      ? await approveRequest(pg, row.id, args.userId, notes)
      : await rejectRequest(pg, row.id, args.userId, notes);
  if (decided.error) {
    return {
      error: {
        code: decided.error.code ?? "failed",
        message: decided.error.message
      },
      requestedBy: row.requestedBy
    };
  }
  return { error: null, requestedBy: row.requestedBy };
}

/**
 * Withdraw the documents' pending requests. With `onlyRequesterOrApprover`,
 * refused (nothing withdrawn) unless the user requested or may decide every one.
 */
export async function cancelPendingApprovals(
  client: Client,
  args: {
    documentType: string;
    documentIds: string[];
    companyId: string;
    userId: string;
    onlyRequesterOrApprover?: boolean;
  }
): Promise<{ error: { message: string } | null }> {
  const documentIds = [...new Set(args.documentIds)];
  if (documentIds.length === 0) return { error: null };
  const pending = await client
    .from("approvalRequest")
    .select("id, companyId, documentType, amount, requestedBy")
    .eq("companyId", args.companyId)
    .eq("documentType", args.documentType as ApprovalDocumentType)
    .eq("status", "Pending")
    .in("documentId", documentIds);
  if (pending.error)
    return { error: { message: "Failed to read the pending approvals" } };
  const rows = pending.data ?? [];
  if (rows.length === 0) return { error: null };

  if (args.onlyRequesterOrApprover) {
    for (const row of rows) {
      if (row.requestedBy === args.userId) continue;
      if (!(await canApproveRequest(client, row, args.userId))) {
        return {
          error: {
            message:
              "Only the requester or an approver can withdraw a pending approval"
          }
        };
      }
    }
  }
  const cancelled = await client
    .from("approvalRequest")
    .update({
      status: "Cancelled",
      updatedBy: args.userId,
      updatedAt: datetime.timestamp()
    })
    .eq("companyId", args.companyId)
    .eq("status", "Pending")
    .in(
      "id",
      rows.map((row) => row.id)
    )
    .select("id");
  if (cancelled.error)
    return { error: { message: "Failed to withdraw the pending approvals" } };
  return { error: null };
}

/**
 * What the document page shows: whether the type needs approval, the pending
 * request and whether the viewer may decide it, and the last decision. A failed
 * read shows approval as required and nobody able to decide (fail closed).
 */
export async function getDocumentApprovalState(
  client: Client,
  args: {
    documentType: string;
    documentId: string;
    companyId: string;
    userId: string;
  }
): Promise<DocumentApprovalState> {
  const closed: DocumentApprovalState = {
    isRequired: true,
    canApprove: false,
    pendingRequestId: null,
    pendingRequestedBy: null,
    lastDecision: null
  };
  const [rule, requests] = await Promise.all([
    getApprovalRuleByAmount(client, args.documentType, args.companyId),
    client
      .from("approvalRequest")
      .select(
        "id, companyId, documentType, amount, requestedBy, status, decisionBy, decisionAt, decisionNotes"
      )
      .eq("companyId", args.companyId)
      .eq("documentType", args.documentType as ApprovalDocumentType)
      .eq("documentId", args.documentId)
      .in("status", ["Pending", "Approved", "Rejected"])
      .order("requestedAt", { ascending: false })
      .limit(20)
  ]);
  if (rule.error || requests.error) return closed;
  const rows = requests.data ?? [];
  const pending = rows.find((row) => row.status === "Pending") ?? null;
  const decided =
    rows.find(
      (row) => row.status === "Approved" || row.status === "Rejected"
    ) ?? null;
  return {
    isRequired: rule.data !== null,
    canApprove: pending
      ? await canApproveRequest(client, pending, args.userId)
      : false,
    pendingRequestId: pending?.id ?? null,
    pendingRequestedBy: pending?.requestedBy ?? null,
    lastDecision: decided
      ? {
          status: decided.status,
          decisionBy: decided.decisionBy,
          decisionAt: decided.decisionAt,
          notes: decided.decisionNotes
        }
      : null
  };
}
