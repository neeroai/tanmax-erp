// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Pedidos: what the record shows of its own past (PED-F4, PED-G): the timeline
// that merges every source by time, the plain words for an edit, and the reasons
// the next authorization or an edit is closed. Pure; the screen translates.

import { parseAbsolute } from "@internationalized/date";
import { EDITABLE_ORDER_STATUSES } from "./orders.tanmax.edicion";
import {
  type OrderApproval,
  type OrderApprovalStep,
  type OrderRefusalCode,
  orderRefusalCode
} from "./orders.tanmax.reglas";

export type TimelineKind =
  | "transition"
  | "downPayment"
  | "approval-request"
  | "approval-decision"
  | "edit";

export type TimelineEntry = {
  /** The source row's id; a request and its decision share it. */
  id: string;
  kind: TimelineKind;
  at: string;
  by: string | null;
  /** The status moved to, the step's document type or the edit's operation. */
  subject: string;
  /** The state of the down payment or approval, when it has one. */
  state: string | null;
  amount: number | null;
  notes: string | null;
};

type Transition = {
  id: string;
  fromStatus: string | null;
  status: string;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
};
type DownPayment = {
  id: string;
  amount: number;
  status: string;
  createdBy: string | null;
  createdAt: string;
};
type Approval = {
  id: string;
  documentType: string;
  status: string;
  requestedBy: string | null;
  requestedAt: string;
  decisionBy: string | null;
  decisionAt: string | null;
  decisionNotes: string | null;
};
type Version = {
  id: string;
  version: number;
  operation: string;
  createdBy: string | null;
  createdAt: string;
};

/** Newest first; equal instants keep the order the sources were given in. */
function newestFirst(a: TimelineEntry, b: TimelineEntry) {
  try {
    return parseAbsolute(b.at, "UTC").compare(parseAbsolute(a.at, "UTC"));
  } catch {
    return 0;
  }
}

/**
 * Transitions, down payments, authorization requests and decisions and edits as
 * one list, newest first. A request still waiting has no decision entry.
 */
export function mergeTimeline(source: {
  transitions: readonly Transition[];
  downPayments: readonly DownPayment[];
  approvals: readonly Approval[];
  versions: readonly Version[];
}): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...source.transitions.map((row) => ({
      id: row.id,
      kind: "transition" as const,
      at: row.createdAt,
      by: row.createdBy,
      subject: row.status,
      state: null,
      amount: null,
      notes: row.notes
    })),
    ...source.downPayments.map((row) => ({
      id: row.id,
      kind: "downPayment" as const,
      at: row.createdAt,
      by: row.createdBy,
      subject: "downPayment",
      state: row.status,
      amount: row.amount,
      notes: null
    })),
    ...source.approvals.flatMap((row) => {
      const request: TimelineEntry = {
        id: row.id,
        kind: "approval-request",
        at: row.requestedAt,
        by: row.requestedBy,
        subject: row.documentType,
        state: "Pending",
        amount: null,
        notes: null
      };
      if (row.status === "Pending" || !row.decisionAt) return [request];
      return [
        request,
        {
          id: row.id,
          kind: "approval-decision" as const,
          at: row.decisionAt,
          by: row.decisionBy,
          subject: row.documentType,
          state: row.status,
          amount: null,
          notes: row.decisionNotes
        }
      ];
    }),
    ...source.versions.map((row) => ({
      id: row.id,
      kind: "edit" as const,
      at: row.createdAt,
      by: row.createdBy,
      subject: row.operation,
      state: null,
      amount: null,
      notes: null
    }))
  ];
  return entries.sort(newestFirst);
}

export type ChangeKind =
  | "quantity"
  | "discount"
  | "item"
  | "add"
  | "remove"
  | "deliveryDate"
  | "other";

export type Change = {
  kind: ChangeKind;
  /** The product the change is about, when it has one. */
  subject: string | null;
  from: string | null;
  to: string | null;
};

const DASH = "—";

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

const text = (value: unknown): string | null =>
  typeof value === "string" && value ? value : null;

const number = (value: unknown): string =>
  typeof value === "number" && Number.isFinite(value) ? String(value) : DASH;

const linesOf = (value: unknown) =>
  (Array.isArray(value) ? value : [value])
    .map(asRecord)
    .filter((line) => Object.keys(line).length > 0);

const lineLabel = (line: Record<string, unknown>) =>
  `${text(line.description) ?? DASH} × ${number(line.quantity)}`;

/** What one stored edit changed, as values the screen words. */
export function describeChange(version: {
  operation: string;
  before: unknown;
  after: unknown;
}): Change {
  const before = asRecord(version.before);
  const after = asRecord(version.after);
  const subject = text(after.description) ?? text(before.description);
  switch (version.operation) {
    case "setQuantity":
      return {
        kind: "quantity",
        subject,
        from: number(before.quantity),
        to: number(after.quantity)
      };
    case "setDiscount":
      return {
        kind: "discount",
        subject,
        from:
          typeof before.discount === "number" ? `${before.discount}%` : DASH,
        to: typeof after.discount === "number" ? `${after.discount}%` : DASH
      };
    case "setItem":
      return {
        kind: "item",
        subject: null,
        from: text(before.description) ?? DASH,
        to: text(after.description) ?? DASH
      };
    case "add":
      return {
        kind: "add",
        subject: null,
        from: null,
        to: linesOf(version.after).map(lineLabel).join(", ") || DASH
      };
    case "remove":
      return {
        kind: "remove",
        subject: null,
        from: lineLabel(before),
        to: null
      };
    case "setDeliveryDate":
      return {
        kind: "deliveryDate",
        subject: null,
        from: text(before.date) ?? DASH,
        to: text(after.date) ?? DASH
      };
    default:
      return { kind: "other", subject: null, from: null, to: null };
  }
}

export type StepBlock = "downPayment" | "previousStep" | "measure";

/** Why a step that is neither given nor requested cannot be given yet. */
export function stepBlock(
  step: OrderApprovalStep,
  order: {
    status: string;
    hasDownPayment: boolean;
    approved: readonly OrderApproval[];
  }
): StepBlock | null {
  if (step === "Supply") return order.hasDownPayment ? null : "downPayment";
  if (step === "Production") {
    if (!order.approved.includes("Supply")) return "previousStep";
    return order.status === "Measured" ? null : "measure";
  }
  return order.approved.includes("Production") ? null : "previousStep";
}

export type EditBlock = "status" | "frozen";

/** Why the lines cannot change, or null while they can (PED-F1). */
export function orderEditBlock(order: {
  status: string;
  productionApproved: boolean;
}): EditBlock | null {
  if (!EDITABLE_ORDER_STATUSES.includes(order.status)) return "status";
  return order.productionApproved ? "frozen" : null;
}

/** What an order action answers: done, or refused with the database's code. */
export type OrderActionResult =
  | { ok: true }
  | {
      ok: false;
      /** The refusal the screen translates, or null for any other failure. */
      code: OrderRefusalCode | null;
      /** A refusal the action itself made before reaching the database. */
      reason: "amount" | "date" | "file" | "notes" | "edit" | null;
      /** The English text of a receipt refusal. */
      detail: string | null;
    };

/** A refused action's answer, reading the code out of a database message. */
export function orderFailure(
  message: string | null | undefined,
  reason: Extract<OrderActionResult, { ok: false }>["reason"] = null,
  detail: string | null = null
): OrderActionResult {
  return { ok: false, code: orderRefusalCode(message), reason, detail };
}
