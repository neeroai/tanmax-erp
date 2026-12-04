// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/**
 * What this edition ships now, later or not at all, per menu entry. An entry
 * not listed ships now. "soon" shows the entry disabled, «Próximamente» on hover;
 * "hidden" removes it. Javier's phase map (2026-12-01): phase 2 is soon,
 * phase 3 and "no" are hidden, Quality and Production are hidden whole, and
 * Inventory waits whole (Javier 2026-12-01).
 * The names are in `.claude/rules/menu-lexicon.md`.
 */
export type EditionPhase = "soon" | "hidden";

/** Rail entries, by module key (`useModules`). */
export const MODULE_PHASES: Partial<Record<string, EditionPhase>> = {
  production: "hidden",
  quality: "hidden",
  shopFloor: "hidden",
  inventory: "soon",
  projects: "soon",
  purchasing: "soon"
};

// Submodule entries, by the path they open (`?q=` kept: Documents' views
// share one path).
const SOON = new Set([
  "/x/accounting/asset-classes",
  "/x/accounting/charts",
  "/x/accounting/cost-centers",
  "/x/accounting/defaults",
  "/x/accounting/depreciation-runs",
  "/x/accounting/dimensions",
  "/x/accounting/exchange-rates",
  "/x/accounting/fixed-assets",
  "/x/accounting/indirect-pools",
  "/x/accounting/intercompany",
  "/x/accounting/journals",
  "/x/accounting/payment-terms",
  "/x/accounting/revenue-recognition-runs",
  "/x/accounting/sync-tieout",
  "/x/accounting/tax-authorities",
  "/x/accounting/tax-codes",
  "/x/accounting/tax-registrations",
  "/x/accounting/years",
  "/x/reports/tax-liability",
  "/x/documents?q=my",
  "/x/documents?q=recent",
  "/x/documents?q=starred",
  "/x/documents?q=trash",
  "/x/inventory/inventory-count",
  "/x/inventory/kanbans",
  "/x/inventory/picking-lists",
  "/x/inventory/quantities",
  "/x/inventory/shipments",
  "/x/inventory/stock-movements",
  "/x/inventory/stock-transfers",
  "/x/inventory/storage-rules",
  "/x/inventory/storage-types",
  "/x/inventory/storage-units",
  "/x/inventory/tracked-entities",
  "/x/inventory/warehouse-transfers",
  "/x/projects/issue",
  "/x/traceability",
  "/x/invoicing/charges",
  "/x/invoicing/reimbursements",
  "/x/invoicing/supplier-credits",
  "/x/items/change-notice-actions",
  "/x/items/change-notice-types",
  "/x/items/change-notices",
  "/x/items/consumables",
  "/x/items/dimensions",
  "/x/items/finishes",
  "/x/items/forms",
  "/x/items/grades",
  "/x/items/groups",
  "/x/items/materials",
  "/x/items/substances",
  "/x/items/tools",
  "/x/items/types",
  "/x/people/attributes",
  "/x/people/departments",
  "/x/people/holidays",
  "/x/people/shifts",
  "/x/people/timecard",
  "/x/sales/contracts",
  "/x/sales/project-contracts",
  "/x/sales/rental-agreements",
  "/x/sales/return-reasons",
  "/x/sales/rmas",
  "/x/service-jobs/assets",
  "/x/settings/api-keys",
  "/x/settings/backups",
  "/x/settings/custom-fields",
  "/x/settings/demo-data",
  "/x/settings/inventory",
  "/x/settings/invoicing",
  "/x/settings/items",
  "/x/settings/people",
  "/x/settings/planning",
  "/x/settings/printing",
  "/x/settings/projects",
  "/x/settings/purchasing",
  "/x/settings/resources",
  "/x/settings/security",
  "/x/settings/sequences",
  "/x/settings/serial-numbers",
  "/x/settings/time",
  "/x/users/groups",
  "/x/users/operators"
]);

const HIDDEN = new Set([
  "/x/accounting/fleet",
  "/x/accounting/indirect-rates",
  "/x/accounting/lease-runs",
  "/x/settings/itar-certifications",
  "/x/projects/approvals",
  "/x/projects/labor-categories",
  "/x/projects/reports",
  "/x/timesheet",
  "/x/settings/production",
  "/x/settings/quality",
  "/x/resources/assignments",
  "/x/resources/failure-modes",
  "/x/resources/locations",
  "/x/resources/maintenance",
  "/x/resources/processes",
  "/x/resources/scheduled-maintenance",
  "/x/resources/suggestions",
  "/x/resources/training",
  "/x/resources/work-centers"
]);

// Lists that ship now whose filtered views (a `to` with its own query) ship
// later: the receipt views by inspection status.
const SOON_FILTERED_VIEWS = new Set(["/x/inventory/receipts"]);

export function phaseOfRoute(route: {
  to: string;
  q?: string;
}): EditionPhase | undefined {
  const [pathname, query] = route.to.split("?");
  const key = route.q ? `${pathname}?q=${route.q}` : pathname;
  if (HIDDEN.has(key)) return "hidden";
  if (SOON.has(key)) return "soon";
  if (query && SOON_FILTERED_VIEWS.has(pathname)) return "soon";
  return undefined;
}
