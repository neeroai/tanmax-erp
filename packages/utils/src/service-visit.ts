// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/** The order's external folio, when present, is the name the visit's team uses. */
export function serviceVisitOrderLabel(
  order: { salesOrderId: string | null; customFields?: unknown } | null
): string {
  if (!order) return "";
  const folio = (order.customFields as Record<string, unknown> | null)
    ?.saeFolio;
  return typeof folio === "string" && folio
    ? folio
    : (order.salesOrderId ?? "");
}

/** Reads the snapshotted completion requirements shared by ERP and MES. */
export function parseVisitCompletionPolicy(value: unknown): {
  checklist: string[]; before: number; after: number; general: number;
} | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const policy = value as Record<string, unknown>;
  if (!Array.isArray(policy.checklist) || policy.checklist.length > 30 ||
      !policy.checklist.every((item) => typeof item === "string" && item.trim().length > 0 && item.trim().length <= 300)) return null;
  for (const key of ["before", "after", "general"] as const) {
    if (typeof policy[key] !== "number" || !Number.isInteger(policy[key]) || policy[key] < 0 || policy[key] > 20) return null;
  }
  return { checklist: policy.checklist as string[], before: policy.before as number, after: policy.after as number, general: policy.general as number };
}
