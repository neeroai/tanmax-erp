// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: sales.service.ts salesLineGate / salesDocumentGate, invoicing.server.ts,
// inventory.service.ts storageRuleViolations, mes issue.server.ts / kanban-scan.server.ts,
// sales.server.ts sales rule writes, the inventory+/storage-rules* and items+/rules.*
// and resources+/work-centers.rules.* routes, the $itemId.inventory loaders.
// Semantics: modules/sales/AGENTS.md (Sales Rules), modules/inventory/AGENTS.md (Storage
// Rules), the StorageRulesGroups reach badges; the AST engine is AGPL @carbon/utils.
// Every load failure throws: a swallowed read would turn a compliance rule off silently.

import type { Database } from "@carbon/database";
import {
  breakQuantities,
  type CompiledRule,
  type ConditionAst,
  compileSalesRuleWithCache,
  compileWithCache,
  evaluateRules,
  type RuleContext,
  type RuleSurface,
  ruleAppliesToItem,
  type Severity,
  type TransactionSurface,
  toItemFilter,
  type Violation
} from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";

type Client = SupabaseClient<Database>;
type Family = "storage" | "sales";
type TargetType = "item" | "workCenter";
type RuleRow = Database["public"]["Tables"]["enforcementRule"]["Row"];
type Surface = Database["public"]["Enums"]["enforcementRuleSurface"];
type WriteError = { message: string; [key: string]: any };
type WriteResult<T = any> = { data: T | null; error: WriteError | null };

export type SalesRuleCheck = {
  violations: Violation[];
  ruleNames: Record<string, string>;
  [key: string]: any;
};

export function dedupeViolations<
  V extends { ruleId?: string; lineId?: string; message?: string }
>(violations: V[]): V[] {
  const seen = new Set<string>();
  return violations.filter((v) => {
    const key = `${v.ruleId}|${v.lineId}|${v.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** An error rule always blocks; a warning blocks until it is acknowledged. */
export function isBlocked(
  violations: readonly { severity?: string }[],
  acknowledged?: boolean | null
): boolean {
  return (
    violations.some((v) => v.severity === "error") ||
    (!acknowledged && violations.length > 0)
  );
}

const BATCH = 100;
const PAGE = 1000;

function batches<T>(values: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < values.length; i += BATCH)
    out.push(values.slice(i, i + BATCH));
  return out;
}

const unique = <T>(values: (T | null | undefined)[]): T[] => [
  ...new Set(values.filter((v): v is T => v !== null && v !== undefined))
];

function fail(
  what: string,
  error: { message?: string } | null | undefined
): never {
  throw new Error(
    `Could not ${what}${error?.message ? `: ${error.message}` : ""}`
  );
}

// ---------------------------------------------------------------------------
// Loads

async function loadActiveRules(
  client: Client,
  companyId: string,
  family: Family,
  surface: Surface,
  targetType: TargetType
): Promise<RuleRow[]> {
  const rules = await client
    .from("enforcementRule")
    .select("*")
    .eq("companyId", companyId)
    .eq("family", family)
    .eq("targetType", targetType)
    .eq("active", true)
    .contains("surfaces", [surface])
    .order("name");
  if (rules.error) fail("load the rules", rules.error);
  return rules.data ?? [];
}

/** ruleId → the targets pinned to it, among these rules and targets. */
async function loadPins(
  client: Client,
  companyId: string,
  targetType: TargetType,
  ruleIds: string[],
  targetIds: string[]
): Promise<Map<string, Set<string>>> {
  const pins = new Map<string, Set<string>>();
  if (ruleIds.length === 0 || targetIds.length === 0) return pins;
  for (const ruleBatch of batches(ruleIds)) {
    for (const targetBatch of batches(targetIds)) {
      // A batch can match up to BATCH² pins, past PostgREST's row cap: page it.
      for (let from = 0; ; from += PAGE) {
        const read =
          targetType === "item"
            ? await client
                .from("enforcementRuleItemAssignment")
                .select("ruleId, targetId:itemId")
                .eq("companyId", companyId)
                .in("ruleId", ruleBatch)
                .in("itemId", targetBatch)
                .order("ruleId")
                .order("itemId")
                .range(from, from + PAGE - 1)
            : await client
                .from("enforcementRuleWorkCenterAssignment")
                .select("ruleId, targetId:workCenterId")
                .eq("companyId", companyId)
                .in("ruleId", ruleBatch)
                .in("workCenterId", targetBatch)
                .order("ruleId")
                .order("workCenterId")
                .range(from, from + PAGE - 1);
        if (read.error) fail("load the rule assignments", read.error);
        const rows = (read.data ?? []) as {
          ruleId: string;
          targetId: string;
        }[];
        for (const row of rows)
          pins.set(
            row.ruleId,
            (pins.get(row.ruleId) ?? new Set()).add(row.targetId)
          );
        if (rows.length < PAGE) break;
      }
    }
  }
  return pins;
}

type ItemContext = NonNullable<RuleContext["item"]>;

async function loadItems(
  client: Client,
  companyId: string,
  itemIds: string[]
): Promise<Map<string, ItemContext>> {
  const items = new Map<string, ItemContext>();
  for (const batch of batches(itemIds)) {
    const [read, costs] = await Promise.all([
      client
        .from("item")
        .select("id, readableId, type, replenishmentSystem, itemTrackingType")
        .eq("companyId", companyId)
        .in("id", batch),
      client
        .from("itemCost")
        .select("itemId, itemPostingGroupId")
        .eq("companyId", companyId)
        .in("itemId", batch)
    ]);
    if (read.error) fail("load the items", read.error);
    if (costs.error) fail("load the item posting groups", costs.error);
    const groups = new Map(
      (costs.data ?? []).map((row) => [row.itemId, row.itemPostingGroupId])
    );
    const customFields = await loadItemCustomFields(
      client,
      companyId,
      read.data ?? []
    );
    for (const { readableId, ...row } of read.data ?? []) {
      items.set(row.id, {
        ...row,
        itemPostingGroupId: groups.get(row.id) ?? null,
        customFields: customFields.get(`${row.type}|${readableId}`) ?? {}
      });
    }
  }
  return items;
}

// An item's custom fields live on its type's row, keyed by the item's readableId
// (the parts/tools/... list views join `item.readableId = <type>.id`).
const TYPE_TABLES = {
  Part: "part",
  Tool: "tool",
  Material: "material",
  Consumable: "consumable",
  Service: "service"
} as const;

async function loadItemCustomFields(
  client: Client,
  companyId: string,
  items: { readableId: string; type: string }[]
): Promise<Map<string, Record<string, unknown>>> {
  const found = new Map<string, Record<string, unknown>>();
  for (const [type, table] of Object.entries(TYPE_TABLES)) {
    const ids = unique(
      items.filter((item) => item.type === type).map((item) => item.readableId)
    );
    if (ids.length === 0) continue;
    const read = await client
      .from(table)
      .select("id, customFields")
      .eq("companyId", companyId)
      .in("id", ids);
    if (read.error) fail("load the item custom fields", read.error);
    for (const row of (read.data ?? []) as {
      id: string;
      customFields: unknown;
    }[]) {
      found.set(
        `${type}|${row.id}`,
        (row.customFields as Record<string, unknown> | null) ?? {}
      );
    }
  }
  return found;
}

type CustomerContext = NonNullable<RuleContext["customer"]>;

async function loadCustomer(
  client: Client,
  companyId: string,
  customerId: string | null | undefined,
  customerLocationId: string | null | undefined
): Promise<CustomerContext | undefined> {
  if (!customerId) return undefined;
  const customer = await client
    .from("customer")
    .select("id, customerTypeId, customerStatusId, customFields")
    .eq("companyId", companyId)
    .eq("id", customerId)
    .maybeSingle();
  if (customer.error) fail("load the customer", customer.error);
  if (!customer.data) fail("find the customer", null);
  let location: Record<string, unknown> | undefined;
  if (customerLocationId) {
    const read = await client
      .from("customerLocation")
      .select("id, addressId")
      .eq("companyId", companyId)
      .eq("id", customerLocationId)
      .maybeSingle();
    if (read.error) fail("load the ship-to location", read.error);
    if (read.data) {
      const address = read.data.addressId
        ? await client
            .from("address")
            .select("countryCode")
            .eq("companyId", companyId)
            .eq("id", read.data.addressId)
            .maybeSingle()
        : null;
      if (address?.error) fail("load the ship-to address", address.error);
      location = {
        id: read.data.id,
        countryCode: address?.data?.countryCode ?? null
      };
    }
  }
  const { customFields, ...fields } = customer.data;
  return {
    ...fields,
    customFields: (customFields as Record<string, unknown> | null) ?? {},
    // No ship-to: absent, so a rule on its country reports "Customer location is required".
    ...(location ? { location } : {})
  };
}

function ruleNamesOf(rules: RuleRow[]): Record<string, string> {
  return Object.fromEntries(rules.map((rule) => [rule.id, rule.name]));
}

/** A rule reaches an item through its filters (empty = every item) or a pin. */
function reachesItem(
  rule: RuleRow,
  item: ItemContext,
  pins: Map<string, Set<string>>
): boolean {
  if (pins.get(rule.id)?.has(String(item.id))) return true;
  return ruleAppliesToItem(item, toItemFilter(rule));
}

function compileStorage(rule: RuleRow): CompiledRule {
  return compileWithCache({
    id: rule.id,
    targetType: rule.targetType,
    severity: rule.severity as Severity,
    message: rule.message,
    conditionAst: rule.conditionAst as unknown as ConditionAst,
    surfaces: rule.surfaces as TransactionSurface[],
    updatedAt: rule.updatedAt,
    active: rule.active
  });
}

function compileSales(rule: RuleRow): CompiledRule {
  return compileSalesRuleWithCache({
    id: rule.id,
    severity: rule.severity as Severity,
    message: rule.message,
    conditionAst: rule.conditionAst as unknown as ConditionAst,
    surfaces: rule.surfaces as any,
    updatedAt: rule.updatedAt,
    active: rule.active
  });
}

// ---------------------------------------------------------------------------
// Sales rules

type SalesSurface = "quoteLine" | "salesOrderLine" | "salesInvoiceLine";
type SalesLine = { lineId: string; itemId: string | null; quantity: number };

/**
 * Check sales lines against the company's active sales rules on `surface`, for
 * one customer ship-to. Read with the service role: the check must see every
 * rule whatever the acting user may read.
 */
export async function evaluateSalesRuleLines(args: {
  client: Client;
  companyId: string;
  userId?: string;
  surface: SalesSurface;
  lines: SalesLine[];
  customerId: string | null;
  customerLocationId: string | null;
}): Promise<SalesRuleCheck> {
  const { client, companyId, surface } = args;
  const lines = args.lines.filter(
    (line): line is SalesLine & { itemId: string } => !!line.itemId
  );
  if (lines.length === 0) return { violations: [], ruleNames: {} };
  const rules = await loadActiveRules(
    client,
    companyId,
    "sales",
    surface,
    "item"
  );
  if (rules.length === 0) return { violations: [], ruleNames: {} };

  const itemIds = unique(lines.map((line) => line.itemId));
  const [items, pins, customer] = await Promise.all([
    loadItems(client, companyId, itemIds),
    loadPins(
      client,
      companyId,
      "item",
      rules.map((rule) => rule.id),
      itemIds
    ),
    loadCustomer(client, companyId, args.customerId, args.customerLocationId)
  ]);

  const violations: Violation[] = [];
  for (const line of lines) {
    const item = items.get(line.itemId);
    if (!item) fail(`find item ${line.itemId}`, null);
    const compiled = rules
      .filter((rule) => reachesItem(rule, item, pins))
      .map(compileSales);
    const context: RuleContext = {
      item,
      customer,
      transaction: { quantity: line.quantity }
    };
    for (const violation of evaluateRules(compiled, context, surface)) {
      violations.push({ ...violation, lineId: line.lineId });
    }
  }
  return { violations, ruleNames: ruleNamesOf(rules) };
}

type ShipTo = { customerId: string | null; customerLocationId: string | null };

/**
 * Where a sales order ships: the drop-ship location when `dropShipment` is set
 * (null when it is missing, never the header's, a different address), else the
 * header's customer location.
 */
export async function resolveSalesOrderShipTo(
  client: Client,
  salesOrderId: string,
  companyId: string
): Promise<ShipTo> {
  const [order, shipment] = await Promise.all([
    client
      .from("salesOrder")
      .select("customerId, customerLocationId")
      .eq("companyId", companyId)
      .eq("id", salesOrderId)
      .maybeSingle(),
    client
      .from("salesOrderShipment")
      .select("dropShipment, customerLocationId")
      .eq("companyId", companyId)
      .eq("id", salesOrderId)
      .maybeSingle()
  ]);
  if (order.error) fail("load the sales order", order.error);
  if (shipment.error) fail("load the sales order shipment", shipment.error);
  if (!order.data) fail(`find sales order ${salesOrderId}`, null);
  if (shipment.data?.dropShipment) {
    return {
      customerId: order.data.customerId,
      customerLocationId: shipment.data.customerLocationId ?? null
    };
  }
  return {
    customerId: order.data.customerId,
    customerLocationId: order.data.customerLocationId ?? null
  };
}

/** A sales invoice's ship-to (its shipment's customer location), never the bill-to. */
export async function resolveSalesInvoiceShipTo(
  client: Client,
  invoiceId: string,
  companyId: string
): Promise<ShipTo> {
  const [invoice, shipment] = await Promise.all([
    client
      .from("salesInvoice")
      .select("customerId")
      .eq("companyId", companyId)
      .eq("id", invoiceId)
      .maybeSingle(),
    client
      .from("salesInvoiceShipment")
      .select("customerLocationId")
      .eq("companyId", companyId)
      .eq("id", invoiceId)
      .maybeSingle()
  ]);
  if (invoice.error) fail("load the sales invoice", invoice.error);
  if (shipment.error) fail("load the sales invoice shipment", shipment.error);
  if (!invoice.data) fail(`find sales invoice ${invoiceId}`, null);
  return {
    customerId: invoice.data.customerId,
    customerLocationId: shipment.data?.customerLocationId ?? null
  };
}

function merge(into: SalesRuleCheck, from: SalesRuleCheck) {
  into.violations.push(...from.violations);
  Object.assign(into.ruleNames, from.ruleNames);
}

/**
 * Check every line of a sales document. A quote or RFQ line is checked at each
 * of its quantity breaks (a minimum fires on the smallest, a maximum on the
 * largest); an RFQ is checked as the quote it becomes. Throws when anything
 * cannot be read, so the caller fails closed.
 */
export async function evaluateSalesRulesForSalesDocument(args: {
  client: Client;
  companyId: string;
  userId?: string;
  documentType: "quote" | "salesOrder" | "salesRfq" | "salesInvoice";
  documentId: string;
}): Promise<SalesRuleCheck> {
  const { client, companyId, documentId } = args;
  const base = { client, companyId, userId: args.userId };

  if (args.documentType === "quote" || args.documentType === "salesRfq") {
    const header =
      args.documentType === "quote"
        ? await client
            .from("quote")
            .select("customerId, customerLocationId")
            .eq("companyId", companyId)
            .eq("id", documentId)
            .maybeSingle()
        : await client
            .from("salesRfq")
            .select("customerId, customerLocationId")
            .eq("companyId", companyId)
            .eq("id", documentId)
            .maybeSingle();
    if (header.error) fail("load the document", header.error);
    if (!header.data) fail(`find ${args.documentType} ${documentId}`, null);
    const lines =
      args.documentType === "quote"
        ? await client
            .from("quoteLine")
            .select("id, itemId, quantity")
            .eq("companyId", companyId)
            .eq("quoteId", documentId)
            // A line marked No Quote is not offered, so it is not sold.
            .neq("status", "No Quote")
        : await client
            .from("salesRfqLine")
            .select("id, itemId, quantity")
            .eq("companyId", companyId)
            .eq("salesRfqId", documentId);
    if (lines.error) fail("load the document lines", lines.error);
    return evaluateSalesRuleLines({
      ...base,
      surface: "quoteLine",
      lines: (lines.data ?? []).flatMap((line) =>
        breakQuantities(line.quantity).map((quantity) => ({
          lineId: line.id,
          itemId: line.itemId,
          quantity
        }))
      ),
      customerId: header.data.customerId,
      customerLocationId: header.data.customerLocationId
    });
  }

  if (args.documentType === "salesOrder") {
    const [shipTo, lines] = await Promise.all([
      resolveSalesOrderShipTo(client, documentId, companyId),
      client
        .from("salesOrderLine")
        .select("id, itemId, saleQuantity")
        .eq("companyId", companyId)
        .eq("salesOrderId", documentId)
    ]);
    if (lines.error) fail("load the sales order lines", lines.error);
    return evaluateSalesRuleLines({
      ...base,
      surface: "salesOrderLine",
      lines: (lines.data ?? []).map((line) => ({
        lineId: line.id,
        itemId: line.itemId,
        quantity: Number(line.saleQuantity ?? 1)
      })),
      ...shipTo
    });
  }

  // A sales invoice line from an order ships where the order does; any other
  // line ships to the invoice's own ship-to.
  const lines = await client
    .from("salesInvoiceLine")
    .select("id, itemId, quantity, salesOrderId")
    .eq("companyId", companyId)
    .eq("invoiceId", documentId);
  if (lines.error) fail("load the sales invoice lines", lines.error);
  const byOrder = new Map<string | null, SalesLine[]>();
  for (const line of lines.data ?? []) {
    const key = line.salesOrderId ?? null;
    byOrder.set(key, [
      ...(byOrder.get(key) ?? []),
      {
        lineId: line.id,
        itemId: line.itemId,
        quantity: Number(line.quantity ?? 1)
      }
    ]);
  }
  const result: SalesRuleCheck = { violations: [], ruleNames: {} };
  for (const [salesOrderId, group] of byOrder) {
    const shipTo = salesOrderId
      ? await resolveSalesOrderShipTo(client, salesOrderId, companyId)
      : await resolveSalesInvoiceShipTo(client, documentId, companyId);
    merge(
      result,
      await evaluateSalesRuleLines({
        ...base,
        surface: "salesInvoiceLine",
        lines: group,
        ...shipTo
      })
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// Storage rules

type StorageLine = {
  lineId: string;
  itemId: string | null;
  quantity?: number | null;
  storageUnitId?: string | null;
  locationId?: string | null;
  workCenterId?: string | null;
  operation?: Record<string, unknown> | null;
};

/**
 * Check warehouse or shop-floor lines against the active storage rules of
 * `targetType` on `surface`. An item rule reaches an item through its filters
 * or a pin; a work-center rule reaches every work center when `appliesToAll`,
 * else its pinned ones.
 */
export async function evaluateLinesForSurface(input: {
  client: Client;
  companyId: string;
  userId?: string;
  targetType: TargetType;
  surface: TransactionSurface;
  lines: StorageLine[];
}): Promise<SalesRuleCheck> {
  const { client, companyId, targetType, surface } = input;
  const lines = input.lines.filter((line) =>
    targetType === "item" ? !!line.itemId : !!line.workCenterId
  );
  if (lines.length === 0) return { violations: [], ruleNames: {} };
  const rules = await loadActiveRules(
    client,
    companyId,
    "storage",
    surface,
    targetType
  );
  if (rules.length === 0) return { violations: [], ruleNames: {} };

  const itemIds = unique(lines.map((line) => line.itemId));
  const targetIds =
    targetType === "item"
      ? itemIds
      : unique(lines.map((line) => line.workCenterId));
  const storageUnitIds = unique(lines.map((line) => line.storageUnitId));
  const [items, pins, units, workCenters] = await Promise.all([
    loadItems(client, companyId, itemIds),
    loadPins(
      client,
      companyId,
      targetType,
      rules.map((rule) => rule.id),
      targetIds
    ),
    loadStorageUnits(client, companyId, storageUnitIds),
    targetType === "workCenter"
      ? loadWorkCenters(client, companyId, targetIds)
      : new Map<string, Record<string, unknown>>()
  ]);

  const violations: Violation[] = [];
  for (const line of lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    if (line.itemId && !item) fail(`find item ${line.itemId}`, null);
    const reaching = rules.filter((rule) => {
      if (targetType === "workCenter")
        return (
          rule.appliesToAll ||
          !!pins.get(rule.id)?.has(String(line.workCenterId))
        );
      return reachesItem(rule, item!, pins);
    });
    if (reaching.length === 0) continue;
    const unit = line.storageUnitId ? units.get(line.storageUnitId) : undefined;
    const context: RuleContext = {
      item,
      storageUnit:
        unit ?? (line.storageUnitId ? { id: line.storageUnitId } : undefined),
      workCenter: line.workCenterId
        ? workCenters.get(line.workCenterId)
        : undefined,
      operation: line.operation ?? undefined,
      transaction: {
        quantity: Number(line.quantity ?? 0),
        locationId: line.locationId ?? null
      }
    };
    for (const violation of evaluateRules(
      reaching.map(compileStorage),
      context,
      surface as RuleSurface
    )) {
      violations.push({ ...violation, lineId: line.lineId });
    }
  }
  return { violations, ruleNames: ruleNamesOf(rules) };
}

async function loadStorageUnits(
  client: Client,
  companyId: string,
  ids: string[]
) {
  const units = new Map<string, Record<string, unknown>>();
  for (const batch of batches(ids)) {
    const read = await client
      .from("storageUnit")
      .select("id, storageTypeIds, locationId")
      .eq("companyId", companyId)
      .in("id", batch);
    if (read.error) fail("load the storage units", read.error);
    for (const row of read.data ?? []) {
      // Every type of the bin: the evaluator matches an array value when any element does.
      units.set(row.id, {
        id: row.id,
        storageTypeId: row.storageTypeIds ?? [],
        locationId: row.locationId
      });
    }
  }
  return units;
}

async function loadWorkCenters(
  client: Client,
  companyId: string,
  ids: string[]
) {
  const centers = new Map<string, Record<string, unknown>>();
  for (const batch of batches(ids)) {
    const read = await client
      .from("workCenter")
      .select("id, locationId, active")
      .eq("companyId", companyId)
      .in("id", batch);
    if (read.error) fail("load the work centers", read.error);
    for (const row of read.data ?? []) centers.set(row.id, row);
  }
  return centers;
}

/** The storage rules pinned to one item or work center, and the library to add from. */
export async function getStorageRulesDataForTarget(
  client: Client,
  args: { targetType: TargetType; targetId: string; companyId: string }
) {
  const { targetType, targetId, companyId } = args;
  const library = await client
    .from("enforcementRule")
    .select("id, name, severity, message, active, surfaces")
    .eq("companyId", companyId)
    .eq("family", "storage")
    .eq("targetType", targetType)
    .order("name");
  if (library.error) fail("load the storage rules", library.error);
  const rules = library.data ?? [];
  const pins = await loadPins(
    client,
    companyId,
    targetType,
    rules.map((rule) => rule.id),
    [targetId]
  );
  const assignments = rules
    .filter((rule) => pins.get(rule.id)?.has(targetId))
    .map((rule) => ({
      ruleId: rule.id,
      rule: {
        ...rule,
        severity: rule.severity as Severity,
        surfaces: rule.surfaces as TransactionSurface[]
      },
      inheritedFromId: null,
      inheritedFromName: null
    }));
  return {
    assignments,
    library: rules.map((rule) => ({
      id: rule.id,
      name: rule.name,
      severity: rule.severity as Severity,
      active: rule.active
    }))
  };
}

// ---------------------------------------------------------------------------
// Writes (Tanmax has no plans: no entitlement gate)

type RuleWrite = Partial<
  Omit<RuleRow, "family" | "companyId" | "conditionAst">
> & {
  conditionAst?: unknown;
  [key: string]: any;
};

/**
 * Create a rule (no `id`) or replace one of this company and family. A sales
 * rule is always item-target and never a broadcast (the sales shape CHECK).
 */
export async function upsertEnforcementRule(
  client: Client,
  family: Family,
  companyId: string,
  row: RuleWrite
): Promise<WriteResult<RuleRow>> {
  const { id, createdBy, ...fields } = row;
  const shape =
    family === "sales"
      ? { targetType: "item" as const, appliesToAll: false }
      : {};
  const values = {
    ...fields,
    ...shape,
    conditionAst: fields.conditionAst as any
  };
  if (id) {
    const updated = await client
      .from("enforcementRule")
      .update(values as any)
      .eq("id", id)
      .eq("companyId", companyId)
      .eq("family", family)
      .select("*")
      .maybeSingle();
    if (updated.error) return { data: null, error: updated.error };
    if (!updated.data)
      return { data: null, error: { message: "Rule not found" } };
    return { data: updated.data, error: null };
  }
  if (!createdBy)
    return {
      data: null,
      error: { message: "createdBy is required to create a rule" }
    };
  const inserted = await client
    .from("enforcementRule")
    .insert({ ...(values as any), family, companyId, createdBy })
    .select("*")
    .single();
  if (inserted.error) return { data: null, error: inserted.error };
  return { data: inserted.data, error: null };
}

export async function deleteEnforcementRule(
  client: Client,
  family: Family,
  id: string,
  companyId: string
): Promise<WriteResult<{ id: string }>> {
  const deleted = await client
    .from("enforcementRule")
    .delete()
    .eq("id", id)
    .eq("companyId", companyId)
    .eq("family", family)
    .select("id");
  if (deleted.error) return { data: null, error: deleted.error };
  if (!deleted.data?.length)
    return { data: null, error: { message: "Rule not found" } };
  return { data: { id }, error: null };
}

/** The rule, when it is this company's, of `family`, and (storage) of `targetType`. */
async function ownRule(
  client: Client,
  companyId: string,
  ruleId: string,
  family: Family,
  targetType?: TargetType
): Promise<WriteError | null> {
  const rule = await client
    .from("enforcementRule")
    .select("id, targetType")
    .eq("id", ruleId)
    .eq("companyId", companyId)
    .eq("family", family)
    .maybeSingle();
  if (rule.error) return rule.error;
  if (!rule.data) return { message: "Rule not found" };
  if (targetType && rule.data.targetType !== targetType) {
    return {
      message: `This rule applies to a ${rule.data.targetType}, not a ${targetType}`
    };
  }
  return null;
}

export async function assignSalesRule(
  client: Client,
  args: { itemId: string; ruleId: string; companyId: string; createdBy: string }
): Promise<WriteResult<{ itemId: string; ruleId: string }>> {
  const refused = await ownRule(client, args.companyId, args.ruleId, "sales");
  if (refused) return { data: null, error: refused };
  const pinned = await client
    .from("enforcementRuleItemAssignment")
    .upsert(
      {
        itemId: args.itemId,
        ruleId: args.ruleId,
        companyId: args.companyId,
        createdBy: args.createdBy
      },
      { onConflict: "itemId,ruleId", ignoreDuplicates: true }
    )
    .select("itemId");
  if (pinned.error) return { data: null, error: pinned.error };
  return { data: { itemId: args.itemId, ruleId: args.ruleId }, error: null };
}

export async function unassignSalesRule(
  client: Client,
  args: { itemId: string; ruleId: string; companyId: string }
): Promise<WriteResult<{ itemId: string; ruleId: string }>> {
  const refused = await ownRule(client, args.companyId, args.ruleId, "sales");
  if (refused) return { data: null, error: refused };
  const removed = await client
    .from("enforcementRuleItemAssignment")
    .delete()
    .eq("itemId", args.itemId)
    .eq("ruleId", args.ruleId)
    .eq("companyId", args.companyId)
    .select("itemId");
  if (removed.error) return { data: null, error: removed.error };
  if (!removed.data?.length)
    return {
      data: null,
      error: { message: "The item is not pinned to this rule" }
    };
  return { data: { itemId: args.itemId, ruleId: args.ruleId }, error: null };
}

export async function assignStorageRule(
  client: Client,
  args: {
    targetType: TargetType;
    targetId: string;
    ruleId: string;
    companyId: string;
    userId: string;
  }
): Promise<WriteResult<{ ruleId: string; targetId: string }>> {
  const refused = await ownRule(
    client,
    args.companyId,
    args.ruleId,
    "storage",
    args.targetType
  );
  if (refused) return { data: null, error: refused };
  const row = {
    ruleId: args.ruleId,
    companyId: args.companyId,
    createdBy: args.userId
  };
  const pinned =
    args.targetType === "item"
      ? await client
          .from("enforcementRuleItemAssignment")
          .upsert(
            { ...row, itemId: args.targetId },
            { onConflict: "itemId,ruleId", ignoreDuplicates: true }
          )
          .select("ruleId")
      : await client
          .from("enforcementRuleWorkCenterAssignment")
          .upsert(
            { ...row, workCenterId: args.targetId },
            { onConflict: "workCenterId,ruleId", ignoreDuplicates: true }
          )
          .select("ruleId");
  if (pinned.error) return { data: null, error: pinned.error };
  return {
    data: { ruleId: args.ruleId, targetId: args.targetId },
    error: null
  };
}

export async function unassignStorageRule(
  client: Client,
  args: {
    targetType: TargetType;
    targetId: string;
    ruleId: string;
    companyId: string;
  }
): Promise<WriteResult<{ ruleId: string; targetId: string }>> {
  const refused = await ownRule(
    client,
    args.companyId,
    args.ruleId,
    "storage",
    args.targetType
  );
  if (refused) return { data: null, error: refused };
  const removed =
    args.targetType === "item"
      ? await client
          .from("enforcementRuleItemAssignment")
          .delete()
          .eq("itemId", args.targetId)
          .eq("ruleId", args.ruleId)
          .eq("companyId", args.companyId)
          .select("ruleId")
      : await client
          .from("enforcementRuleWorkCenterAssignment")
          .delete()
          .eq("workCenterId", args.targetId)
          .eq("ruleId", args.ruleId)
          .eq("companyId", args.companyId)
          .select("ruleId");
  if (removed.error) return { data: null, error: removed.error };
  if (!removed.data?.length)
    return { data: null, error: { message: "The rule is not assigned here" } };
  return {
    data: { ruleId: args.ruleId, targetId: args.targetId },
    error: null
  };
}
