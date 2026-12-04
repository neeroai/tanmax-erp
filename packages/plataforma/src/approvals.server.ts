// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: purchasing (finalize, decide, reopen, settle, force delete), projects
// (change requests), items (change notices), quality (documents), invoicing (force
// delete), x+/settings+/approval-rules.*, accounting cost centers, the purchasing
// dashboard; AGENTS.md of purchasing and items, .claude/rules/projects-system.md;
// the AGPL schema (approvalRule with lowerBoundAmount only since
// 20260527000000_remove-approval-rule-upper-bound, approvalRequest, approvalStatus).

import type { Database } from "@carbon/database";
import { type KyselyDatabase, withTransaction } from "@carbon/database/client";
import {
  datetime,
  getPurchaseOrderStatus,
  isOwnSignaturePath
} from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type Kysely, sql } from "kysely";
import {
  adminApprovedDocumentTypes,
  type ApprovalDocumentType
} from "./approvals";
import { isCompanyAdmin as companyAdminCheck } from "./permissions.server";

/** Same check as permissions.server (callers import it from either module). */
export const isCompanyAdmin = companyAdminCheck;

type Client = SupabaseClient<Database>;
type Db = Kysely<KyselyDatabase>;
type Status = Database["public"]["Enums"]["approvalStatus"];
export type ApprovalRuleRow =
  Database["public"]["Tables"]["approvalRule"]["Row"];
type RequestRow = Database["public"]["Tables"]["approvalRequest"]["Row"];
type Refusal = { message: string; code?: string };
type Result = { error: Refusal | null };

/** Only purchase orders are tiered by amount; the other types take one amount-less rule. */
const AMOUNT_TIERED: readonly string[] = ["purchaseOrder"];

const isAdminApproved = (documentType: string) =>
  (adminApprovedDocumentTypes as readonly string[]).includes(documentType);

const refusal = (message: string, code?: string): Result => ({
  error: code ? { message, code } : { message }
});

// ── Rules ────────────────────────────────────────────────────────────────────

/**
 * The enabled rule that covers a document. A purchase order's tiers run from a
 * rule's lower bound up to the next rule's: the rule with the highest lower
 * bound at or below the amount. Below the lowest tier nothing is required.
 * Without an amount, the lowest tier (any rule requires approval). An amount
 * that is not a number takes the highest tier: never fail open.
 */
export function coveringRule(
  rules: readonly ApprovalRuleRow[],
  documentType: string,
  amount?: number | null
): ApprovalRuleRow | null {
  const enabled = rules
    .filter((rule) => rule.enabled && rule.documentType === documentType)
    .sort(
      (a, b) =>
        Number(a.lowerBoundAmount ?? 0) - Number(b.lowerBoundAmount ?? 0)
    );
  if (enabled.length === 0) return null;
  if (
    !AMOUNT_TIERED.includes(documentType) ||
    amount === undefined ||
    amount === null
  ) {
    return enabled[0]!;
  }
  if (!Number.isFinite(Number(amount))) return enabled[enabled.length - 1]!;
  let covering: ApprovalRuleRow | null = null;
  for (const rule of enabled) {
    if (Number(rule.lowerBoundAmount ?? 0) <= Number(amount)) covering = rule;
  }
  return covering;
}

async function readRules(
  client: Client,
  companyId: string,
  documentType?: string
) {
  let query = client
    .from("approvalRule")
    .select("*")
    .eq("companyId", companyId);
  if (documentType)
    query = query.eq("documentType", documentType as ApprovalDocumentType);
  return query
    .order("documentType", { ascending: true })
    .order("lowerBoundAmount", { ascending: true });
}

/** Every rule of the company, by document type and tier. */
export async function getApprovalRules(client: Client, companyId: string) {
  return readRules(client, companyId);
}

/** The company's enabled rules for a document type (does it ask anyone to approve). */
export async function getApprovalRulesForApprover(
  client: Client,
  documentType: string,
  companyId: string
) {
  return client
    .from("approvalRule")
    .select("*")
    .eq("companyId", companyId)
    .eq("documentType", documentType as ApprovalDocumentType)
    .eq("enabled", true)
    .order("lowerBoundAmount", { ascending: true });
}

export async function getApprovalRuleById(
  client: Client,
  id: string,
  companyId: string
) {
  return client
    .from("approvalRule")
    .select("*")
    .eq("id", id)
    .eq("companyId", companyId)
    .maybeSingle();
}

/** The enabled rule covering the document type and amount (`coveringRule`), or none. */
export async function getApprovalRuleByAmount(
  client: Client,
  documentType: string,
  companyId: string,
  amount?: number | null
): Promise<{
  data: ApprovalRuleRow | null;
  error: { message: string } | null;
}> {
  const rules = await readRules(client, companyId, documentType);
  if (rules.error) return { data: null, error: rules.error };
  return {
    data: coveringRule(rules.data ?? [], documentType, amount),
    error: null
  };
}

/**
 * Whether an enabled rule covers the document. A failed read requires it
 * (fail closed). The force-delete types are always decided by an Admin.
 */
export async function isApprovalRequired(
  client: Client,
  documentType: string,
  companyId: string,
  amount?: number | null
): Promise<boolean> {
  if (isAdminApproved(documentType)) return true;
  const rule = await getApprovalRuleByAmount(
    client,
    documentType,
    companyId,
    amount
  );
  if (rule.error) return true;
  return rule.data !== null;
}

type RuleInput = {
  id?: string;
  companyId: string;
  documentType: string;
  enabled: boolean;
  approverGroupIds: string[];
  defaultApproverId?: string | null;
  lowerBoundAmount?: number | null;
  createdBy?: string;
  updatedBy?: string;
};

/**
 * Create a rule (`createdBy`) or update one (`id`, `updatedBy`) of the company.
 * Refused: a force-delete type (an Admin decides those), a second rule for an
 * amount-less type, a second purchase order tier at the same lower bound, a
 * default approver who is not an active employee, a group of another company.
 * The uniqueness reads and the write are separate statements (no unique index
 * on the table): deuda: two Admins saving rules of one type at the same instant
 * can both pass; exit: a partial unique index on (companyId, documentType,
 * lowerBoundAmount).
 */
export async function upsertApprovalRule(client: Client, input: RuleInput) {
  const { id, companyId, documentType } = input;
  if (!companyId)
    return { data: null, error: { message: "A rule needs its company" } };
  if (isAdminApproved(documentType)) {
    return {
      data: null,
      error: {
        message: "An Admin decides this document type; it takes no rule"
      }
    };
  }
  const tiered = AMOUNT_TIERED.includes(documentType);
  const lowerBoundAmount = tiered ? Number(input.lowerBoundAmount ?? 0) : 0;
  if (!Number.isFinite(lowerBoundAmount) || lowerBoundAmount < 0) {
    return {
      data: null,
      error: { message: "The amount must be zero or more" }
    };
  }

  const existing = await readRules(client, companyId, documentType);
  if (existing.error) return { data: null, error: existing.error };
  const others = (existing.data ?? []).filter((rule) => rule.id !== id);
  if (!tiered && others.length > 0) {
    return {
      data: null,
      error: {
        message: "This document type already has a rule; edit it instead"
      }
    };
  }
  if (
    tiered &&
    others.some((rule) => Number(rule.lowerBoundAmount) === lowerBoundAmount)
  ) {
    return {
      data: null,
      error: { message: "A rule already starts at this amount" }
    };
  }

  const defaultApproverId = input.defaultApproverId || null;
  if (defaultApproverId) {
    const approver = await client
      .from("employee")
      .select("id")
      .eq("id", defaultApproverId)
      .eq("companyId", companyId)
      .eq("active", true)
      .maybeSingle();
    if (approver.error) return { data: null, error: approver.error };
    if (!approver.data) {
      return {
        data: null,
        error: {
          message:
            "The default approver must be an active employee of this company"
        }
      };
    }
  }
  const approverGroupIds = [...new Set(input.approverGroupIds ?? [])];
  if (approverGroupIds.length > 0) {
    const groups = await client
      .from("group")
      .select("id")
      .eq("companyId", companyId)
      .in("id", approverGroupIds);
    if (groups.error) return { data: null, error: groups.error };
    if ((groups.data ?? []).length !== approverGroupIds.length) {
      return {
        data: null,
        error: { message: "Every approver group must belong to this company" }
      };
    }
  }
  if (!defaultApproverId && approverGroupIds.length === 0) {
    return {
      data: null,
      error: { message: "Name an approver or an approver group" }
    };
  }

  const fields = {
    documentType: documentType as ApprovalDocumentType,
    enabled: input.enabled,
    approverGroupIds,
    defaultApproverId,
    lowerBoundAmount
  };
  if (id) {
    return client
      .from("approvalRule")
      .update({
        ...fields,
        updatedBy: input.updatedBy ?? null,
        updatedAt: datetime.timestamp()
      })
      .eq("id", id)
      .eq("companyId", companyId)
      .select("id")
      .single();
  }
  if (!input.createdBy)
    return { data: null, error: { message: "A new rule needs its creator" } };
  return client
    .from("approvalRule")
    .insert({ ...fields, companyId, createdBy: input.createdBy })
    .select("id")
    .single();
}

/** Delete the company's rule. A request it covered is then decided by an Admin (`canApproveRequest`). */
export async function deleteApprovalRule(
  client: Client,
  id: string,
  companyId: string
) {
  return client
    .from("approvalRule")
    .delete()
    .eq("id", id)
    .eq("companyId", companyId)
    .select("id")
    .single();
}

// ── Approvers ────────────────────────────────────────────────────────────────

/** The active employees among `userIds`. */
async function activeEmployees(
  client: Client,
  companyId: string,
  userIds: string[]
) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return [];
  const rows = await client
    .from("employee")
    .select("id")
    .eq("companyId", companyId)
    .eq("active", true)
    .in("id", ids);
  if (rows.error) return [];
  const active = new Set((rows.data ?? []).map((row) => row.id));
  return ids.filter((id) => active.has(id));
}

/** The company's active Admins. */
export async function getCompanyAdminIds(
  client: Client,
  companyId: string
): Promise<string[]> {
  const rows = await client
    .from("employee")
    .select("id, employeeType!inner(systemType)")
    .eq("companyId", companyId)
    .eq("active", true)
    .eq("employeeType.systemType", "Admin");
  if (rows.error) return [];
  return (rows.data ?? []).map((row) => row.id);
}

/** A rule's approvers: its default approver and the members of its groups (nested groups included), active only. */
export async function getApproverUserIdsForRule(
  client: Client,
  rule: Pick<
    ApprovalRuleRow,
    "companyId" | "defaultApproverId" | "approverGroupIds"
  >
): Promise<string[]> {
  const ids: string[] = rule.defaultApproverId ? [rule.defaultApproverId] : [];
  const groups = rule.approverGroupIds ?? [];
  if (groups.length > 0) {
    const members = await client.rpc("users_for_groups", { groups });
    if (!members.error && Array.isArray(members.data)) {
      ids.push(
        ...(members.data as unknown[]).filter(
          (id): id is string => typeof id === "string"
        )
      );
    }
  }
  return activeEmployees(client, rule.companyId, ids);
}

/** The approvers of every tier below the one covering `amount` (they see spend that skipped them). */
export async function getLowerTierApproverUserIds(
  client: Client,
  documentType: string,
  companyId: string,
  amount?: number | null
): Promise<string[]> {
  const rules = await readRules(client, companyId, documentType);
  if (rules.error) return [];
  const covering = coveringRule(rules.data ?? [], documentType, amount);
  if (!covering) return [];
  const lower = (rules.data ?? []).filter(
    (rule) =>
      rule.enabled &&
      Number(rule.lowerBoundAmount) < Number(covering.lowerBoundAmount)
  );
  const ids = await Promise.all(
    lower.map((rule) => getApproverUserIdsForRule(client, rule))
  );
  return [...new Set(ids.flat())];
}

/** Whether the user is an approver of the rule: its default approver or in one of its groups (nested). */
async function isRuleApprover(
  client: Client,
  rule: ApprovalRuleRow,
  userId: string
) {
  if (rule.defaultApproverId === userId) return true;
  const groups = rule.approverGroupIds ?? [];
  if (groups.length === 0) return false;
  const mine = await client.rpc("groups_for_user", { uid: userId });
  if (mine.error) return false;
  const set = new Set(mine.data ?? []);
  return groups.some((id) => set.has(id));
}

/**
 * Whether the user may decide a request: an active employee of the company and
 * an approver of the rule covering it. A force-delete request, or one no
 * enabled rule covers any more (the rule was deleted or disabled while it
 * waited), is decided by an Admin. A failed read refuses.
 */
export async function canApproveRequest(
  client: Client,
  request: { amount: number | null; documentType: string; companyId: string },
  userId: string
): Promise<boolean> {
  try {
    const employed = await activeEmployees(client, request.companyId, [userId]);
    if (employed.length === 0) return false;
    if (isAdminApproved(request.documentType)) {
      return await isCompanyAdmin(client, request.companyId, userId);
    }
    const rule = await getApprovalRuleByAmount(
      client,
      request.documentType,
      request.companyId,
      request.amount
    );
    if (rule.error) return false;
    if (!rule.data)
      return await isCompanyAdmin(client, request.companyId, userId);
    return await isRuleApprover(client, rule.data, userId);
  } catch {
    return false;
  }
}

/** The requester may cancel a request that is still pending. */
export function canCancelRequest(
  request: {
    requestedBy: string | null | undefined;
    status: string | null | undefined;
  },
  userId: string
): boolean {
  return request.status === "Pending" && request.requestedBy === userId;
}

// ── Requests ─────────────────────────────────────────────────────────────────

/** A pending approval request exists for the document. A failed read counts as pending. */
export async function hasPendingApproval(
  client: Client,
  documentType: string,
  documentId: string
): Promise<boolean> {
  const pending = await client
    .from("approvalRequest")
    .select("id")
    .eq("documentType", documentType as ApprovalDocumentType)
    .eq("documentId", documentId)
    .eq("status", "Pending")
    .limit(1);
  if (pending.error) return true;
  return (pending.data ?? []).length > 0;
}

const CHUNK = 100;

/** The documents among `documentIds` with a pending request. A failed read counts every one as pending. */
export async function pendingApprovalDocumentIds(
  client: Client,
  args: { documentType: string; documentIds: string[]; companyId: string }
): Promise<Set<string>> {
  const ids = [...new Set(args.documentIds)];
  const pending = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const chunk = ids.slice(i, i + CHUNK);
    const rows = await client
      .from("approvalRequest")
      .select("documentId")
      .eq("companyId", args.companyId)
      .eq("documentType", args.documentType as ApprovalDocumentType)
      .eq("status", "Pending")
      .in("documentId", chunk);
    if (rows.error) return new Set(ids);
    for (const row of rows.data ?? [])
      if (row.documentId) pending.add(row.documentId);
  }
  return pending;
}

/** The document's pending request (the newest, should there be two). */
export async function getLatestApprovalRequestForDocument(
  client: Client,
  documentType: string,
  documentId: string
) {
  return client
    .from("approvalRequest")
    .select("*")
    .eq("documentType", documentType as ApprovalDocumentType)
    .eq("documentId", documentId)
    .eq("status", "Pending")
    .order("requestedAt", { ascending: false })
    .limit(1)
    .maybeSingle();
}

/**
 * Open a request for the document. Refused while one is pending. deuda: the
 * check and the insert are two statements (no unique index); exit: a partial
 * unique index on (companyId, documentType, documentId) WHERE status = 'Pending'.
 */
export async function createApprovalRequest(
  client: Client,
  input: {
    documentType: string;
    documentId: string;
    companyId: string;
    requestedBy: string;
    createdBy: string;
    amount?: number | null;
    /** Why it is asked (required by a cancellation). */
    requestNotes?: string | null;
  }
) {
  const pending = await client
    .from("approvalRequest")
    .select("id")
    .eq("companyId", input.companyId)
    .eq("documentType", input.documentType as ApprovalDocumentType)
    .eq("documentId", input.documentId)
    .eq("status", "Pending")
    .limit(1);
  if (pending.error) return { data: null, error: pending.error };
  if ((pending.data ?? []).length > 0) {
    return {
      data: null,
      error: { message: "An approval request is already pending" }
    };
  }
  return client
    .from("approvalRequest")
    .insert({
      documentType: input.documentType as ApprovalDocumentType,
      documentId: input.documentId,
      companyId: input.companyId,
      requestedBy: input.requestedBy,
      createdBy: input.createdBy,
      amount: input.amount ?? null,
      requestNotes: input.requestNotes ?? null,
      status: "Pending"
    })
    .select("id")
    .single();
}

/** Withdraw a pending request: its requester or one of its approvers. */
export async function cancelApprovalRequest(
  client: Client,
  approvalRequestId: string,
  userId: string
) {
  const request = await client
    .from("approvalRequest")
    .select("id, companyId, documentType, amount, requestedBy, status")
    .eq("id", approvalRequestId)
    .maybeSingle();
  if (request.error) return { error: request.error };
  if (!request.data || request.data.status !== "Pending") {
    return { error: { message: "The approval request is no longer pending" } };
  }
  const allowed =
    request.data.requestedBy === userId ||
    (await canApproveRequest(client, request.data, userId));
  if (!allowed) {
    return {
      error: {
        message: "Only the requester or an approver can withdraw this request"
      }
    };
  }
  const cancelled = await client
    .from("approvalRequest")
    .update({
      status: "Cancelled",
      updatedBy: userId,
      updatedAt: datetime.timestamp()
    })
    .eq("id", approvalRequestId)
    .eq("companyId", request.data.companyId)
    .eq("status", "Pending")
    .select("id");
  if (cancelled.error) return { error: cancelled.error };
  if ((cancelled.data ?? []).length === 0) {
    return { error: { message: "The approval request is no longer pending" } };
  }
  return { error: null };
}

const PAGE = 1000;

/** Every pending request of the company, paged: a cap before the approver filter would hide assigned work. */
async function allPendingRequests(
  client: Client,
  companyId: string
): Promise<{ data: RequestRow[]; error: { message: string } | null }> {
  const rows: RequestRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await client
      .from("approvalRequest")
      .select("*")
      .eq("companyId", companyId)
      .eq("status", "Pending")
      .order("requestedAt", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (page.error) return { data: [], error: page.error };
    rows.push(...(page.data ?? []));
    if ((page.data ?? []).length < PAGE) return { data: rows, error: null };
  }
}

/**
 * The pending requests of the company the user may decide. The requester's own
 * force-delete requests are left out (another Admin decides them).
 */
export async function getPendingApprovalsForApprover(
  client: Client,
  userId: string,
  companyId: string
): Promise<{ data: RequestRow[]; error: { message: string } | null }> {
  const [pending, rules, employed] = await Promise.all([
    allPendingRequests(client, companyId),
    readRules(client, companyId),
    activeEmployees(client, companyId, [userId])
  ]);
  if (pending.error) return { data: [], error: pending.error };
  if (rules.error) return { data: [], error: rules.error };
  if (employed.length === 0) return { data: [], error: null };

  let admin: boolean | null = null;
  const isAdmin = async () =>
    (admin ??= await isCompanyAdmin(client, companyId, userId));
  let groups: Set<string> | null = null;
  const myGroups = async () => {
    if (groups) return groups;
    const mine = await client.rpc("groups_for_user", { uid: userId });
    groups = new Set(mine.error ? [] : (mine.data ?? []));
    return groups;
  };

  const mine: RequestRow[] = [];
  for (const request of pending.data ?? []) {
    if (isAdminApproved(request.documentType)) {
      if (request.requestedBy !== userId && (await isAdmin()))
        mine.push(request);
      continue;
    }
    const rule = coveringRule(
      rules.data ?? [],
      request.documentType,
      request.amount
    );
    if (!rule) {
      if (await isAdmin()) mine.push(request);
      continue;
    }
    if (rule.defaultApproverId === userId) {
      mine.push(request);
      continue;
    }
    const set = await myGroups();
    if ((rule.approverGroupIds ?? []).some((id) => set.has(id)))
      mine.push(request);
  }
  return { data: mine, error: null };
}

/**
 * Who approved the document, for its page and PDF: the newest Approved request,
 * unless a later rejection (one that did not keep a prior version) stands. A
 * rejected edit that kept a version leaves the earlier approval in force.
 */
export async function getDocumentApproval(
  client: Client,
  documentType: string,
  documentId: string,
  companyId: string
): Promise<{
  approvedBy: string | null;
  approvedById: string | null;
  approvedAt: string;
  signaturePath: string | null;
} | null> {
  const requests = await client
    .from("approvalRequest")
    .select(
      "status, decisionBy, decisionAt, decisionSignaturePath, hasPriorVersion"
    )
    .eq("companyId", companyId)
    .eq("documentType", documentType as ApprovalDocumentType)
    .eq("documentId", documentId)
    .in("status", ["Approved", "Rejected"])
    .order("decisionAt", { ascending: false })
    .limit(50);
  if (requests.error) return null;
  const standing = (requests.data ?? []).find(
    (request) => request.status === "Approved" || !request.hasPriorVersion
  );
  if (!standing || standing.status !== "Approved" || !standing.decisionAt)
    return null;
  let approvedBy: string | null = null;
  if (standing.decisionBy) {
    const user = await client
      .from("user")
      .select("fullName")
      .eq("id", standing.decisionBy)
      .maybeSingle();
    // A failed name read shows no name; the approval itself still stands.
    if (user.error) approvedBy = null;
    else approvedBy = user.data?.fullName ?? null;
  }
  return {
    approvedBy,
    approvedById: standing.decisionBy,
    approvedAt: standing.decisionAt,
    signaturePath: standing.decisionSignaturePath
  };
}

// ── Decisions ────────────────────────────────────────────────────────────────

/**
 * Each document type's status move on a decision: the from-state the request
 * waits in and the state it reaches. `null`: the decision leaves the document
 * as it is (a rejected quality document stays Draft, a rejected change notice
 * stays at Engineering Complete).
 */
async function moveDocument(
  trx: Db,
  request: Pick<RequestRow, "documentType" | "documentId" | "companyId">,
  decision: "Approved" | "Rejected",
  userId: string,
  notes: string | null
): Promise<Refusal | null> {
  const { documentId, companyId } = request;
  if (!documentId) return { message: "The approval request names no document" };
  const stamp = { updatedBy: userId, updatedAt: sql<string>`NOW()` };
  const approved = decision === "Approved";
  let moved: { numUpdatedRows: bigint } | null = null;

  switch (request.documentType) {
    case "purchaseOrder": {
      let status: Database["public"]["Enums"]["purchaseOrderStatus"] =
        "Rejected";
      if (approved) {
        const lines = await trx
          .selectFrom("purchaseOrderLine")
          .select([
            "purchaseOrderLineType",
            "invoicedComplete",
            "receivedComplete"
          ])
          .where("purchaseOrderId", "=", documentId)
          .where("companyId", "=", companyId)
          .execute();
        status = getPurchaseOrderStatus(lines).status;
      }
      moved = await trx
        .updateTable("purchaseOrder")
        .set({ status, ...stamp })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("status", "=", "Needs Approval")
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return {
          message: "The purchase order is no longer waiting for approval"
        };
      return null;
    }
    case "supplier": {
      moved = await trx
        .updateTable("supplier")
        .set({ supplierStatus: approved ? "Active" : "Rejected", ...stamp })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("supplierStatus", "=", "Pending")
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return { message: "The supplier is no longer waiting for approval" };
      return null;
    }
    case "qualityDocument": {
      if (!approved) return null;
      moved = await trx
        .updateTable("qualityDocument")
        .set({ status: "Active", ...stamp })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("status", "=", "Draft")
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return {
          message: "The document is no longer a draft waiting for approval"
        };
      return null;
    }
    case "changeOrder": {
      if (!approved) return null;
      moved = await trx
        .updateTable("changeOrder")
        .set({ status: "Implementation", ...stamp })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("status", "=", "Engineering Complete")
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return {
          message: "The change notice is no longer at Engineering Complete"
        };
      return null;
    }
    case "projectChangeRequest": {
      moved = await trx
        .updateTable("projectChangeRequest")
        .set({
          status: approved ? "Approved" : "Rejected",
          decidedBy: userId,
          decidedAt: sql<string>`NOW()`,
          decisionNotes: notes,
          ...stamp
        })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("status", "=", "In Review")
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return { message: "The change request is no longer in review" };
      return null;
    }
    // The database holds the order of these three and what each needs; the
    // authorization itself leaves the sales order where it is.
    case "salesOrderSupply":
    case "salesOrderProduction":
    case "salesOrderDelivery":
      return null;
    case "salesOrderCancellation": {
      if (!approved) return null;
      moved = await trx
        .updateTable("salesOrder")
        .set({ status: "Cancelled", ...stamp })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .where("status", "not in", ["Cancelled", "Invoiced", "Closed"])
        .executeTakeFirst();
      if (Number(moved.numUpdatedRows) === 0)
        return { message: "The order can no longer be cancelled" };
      return null;
    }
    case "quoteDiscard": {
      // Rejected, the quote goes back to where it was asked from.
      const quote = await trx
        .selectFrom("quote")
        .select(["status", "customFields"])
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .forUpdate()
        .executeTakeFirst();
      if (quote?.status !== "Discard Requested")
        return { message: "The quote no longer waits for a discard" };
      const asked = (
        quote.customFields as {
          descarte?: {
            anterior?: Database["public"]["Enums"]["quoteStatus"];
          };
        } | null
      )?.descarte;
      await trx
        .updateTable("quote")
        .set({
          status: approved ? "Cancelled" : (asked?.anterior ?? "Draft"),
          ...stamp
        })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .execute();
      return null;
    }
    case "serviceVisit": {
      // One request schedules a pending visit; on a scheduled one it asks to
      // cancel it. A rejected visit gives its slot back.
      const visit = await trx
        .selectFrom("serviceVisit")
        .select("status")
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .forUpdate()
        .executeTakeFirst();
      if (visit?.status === "Pending") {
        await trx
          .updateTable("serviceVisit")
          .set(
            approved
              ? { status: "Scheduled", ...stamp }
              : { status: "Cancelled", reason: notes ?? "Rejected", ...stamp }
          )
          .where("id", "=", documentId)
          .where("companyId", "=", companyId)
          .execute();
        return null;
      }
      if (visit?.status !== "Scheduled")
        return { message: "The visit no longer waits for a decision" };
      if (!approved) return null;
      const request = await trx
        .selectFrom("approvalRequest")
        .select("requestNotes")
        .where("companyId", "=", companyId)
        .where("documentType", "=", "serviceVisit")
        .where("documentId", "=", documentId)
        .where("status", "=", "Pending")
        .executeTakeFirst();
      await trx
        .updateTable("serviceVisit")
        .set({
          status: "Cancelled",
          reason: request?.requestNotes ?? notes ?? "Cancelled",
          ...stamp
        })
        .where("id", "=", documentId)
        .where("companyId", "=", companyId)
        .execute();
      return null;
    }
    default:
      return {
        message: "An Admin decides this request in the ERP",
        code: "admin-decided"
      };
  }
}

class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

/**
 * Decide a pending request and move its document, in one transaction (the
 * caller's, when `db` is one). The request is locked and re-read first, so a
 * second decision is refused. The document moves only from the state it waits
 * in; a document that left it refuses the decision and nothing is written.
 */
async function decide(
  db: Db,
  approvalRequestId: string,
  userId: string,
  decision: "Approved" | "Rejected",
  notes?: string
): Promise<Result> {
  try {
    await withTransaction(db, async (trx) => {
      const request = await trx
        .selectFrom("approvalRequest")
        .select(["id", "companyId", "documentType", "documentId", "status"])
        .where("id", "=", approvalRequestId)
        .forUpdate()
        .executeTakeFirst();
      if (!request)
        throw new Refused({
          message: "Approval request not found",
          code: "not-found"
        });
      if (request.status !== "Pending") {
        throw new Refused({
          message: "This request was already decided",
          code: "not-pending"
        });
      }
      if (isAdminApproved(request.documentType)) {
        throw new Refused({
          message: "An Admin decides this request in the ERP",
          code: "admin-decided"
        });
      }

      let decisionSignaturePath: string | null = null;
      if (decision === "Approved") {
        const approver = await trx
          .selectFrom("user")
          .select("signaturePath")
          .where("id", "=", userId)
          .executeTakeFirst();
        const own = isOwnSignaturePath(userId, approver?.signaturePath);
        decisionSignaturePath = own ? approver!.signaturePath : null;
        if (request.documentType === "purchaseOrder" && !own) {
          const settings = await trx
            .selectFrom("companySettings")
            .select("requirePurchaseOrderApprovalSignature")
            .where("id", "=", request.companyId)
            .executeTakeFirst();
          if (settings?.requirePurchaseOrderApprovalSignature) {
            throw new Refused({
              message: "Add your signature before approving a purchase order",
              code: "signature-required"
            });
          }
        }
      }

      const moved = await moveDocument(
        trx,
        request,
        decision,
        userId,
        notes ?? null
      );
      if (moved) throw new Refused(moved);

      const written = await trx
        .updateTable("approvalRequest")
        .set({
          status: decision satisfies Status,
          decisionBy: userId,
          decisionAt: sql<string>`NOW()`,
          decisionNotes: notes ?? null,
          decisionSignaturePath,
          updatedBy: userId,
          updatedAt: sql<string>`NOW()`
        })
        .where("id", "=", approvalRequestId)
        .where("companyId", "=", request.companyId)
        .where("status", "=", "Pending")
        .executeTakeFirst();
      if (Number(written.numUpdatedRows) === 0) {
        throw new Refused({
          message: "This request was already decided",
          code: "not-pending"
        });
      }
    });
    return { error: null };
  } catch (error) {
    if (error instanceof Refused) return { error: error.refusal };
    return refusal(
      error instanceof Error ? error.message : "Failed to record the decision"
    );
  }
}

/**
 * Approve a pending request and release its document: a purchase order to its
 * status from its lines, a supplier or quality document to Active, a change
 * notice to Implementation, a project change request to Approved. Copies the
 * approver's own signature to the request; with
 * `requirePurchaseOrderApprovalSignature` a purchase order approver without one
 * is refused (`signature-required`).
 */
export async function approveRequest(
  db: Db,
  approvalRequestId: string,
  userId: string,
  notes?: string
) {
  return decide(db, approvalRequestId, userId, "Approved", notes);
}

/**
 * Reject a pending request: a purchase order, supplier or project change
 * request becomes Rejected; a quality document stays Draft and a change notice
 * at Engineering Complete. Joins the caller's transaction.
 */
export async function rejectRequest(
  db: Db,
  approvalRequestId: string,
  userId: string,
  notes?: string
) {
  return decide(db, approvalRequestId, userId, "Rejected", notes);
}
