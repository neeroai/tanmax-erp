// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  evaluateLinesForSurface,
  evaluateSalesRuleLines,
  evaluateSalesRulesForSalesDocument,
  resolveSalesOrderShipTo,
  upsertEnforcementRule
} from "./rules.server";

type Row = Record<string, any>;

// A stateful PostgREST fake: keeps rows per table and applies the filters the
// engine uses, so a wrong filter shows up as a wrong verdict.
function fakeClient(tables: Record<string, Row[]>, failing: string[] = []) {
  const from = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let window: [number, number] | null = null;
    let aliases: Record<string, string> = {};
    const result = () => {
      if (failing.includes(table)) return { data: null, error: { message: `${table} unavailable` } };
      const matched = (tables[table] ?? []).filter((row) => filters.every((f) => f(row)));
      // PostgREST answers at most 1000 rows unless the query pages.
      const rows = window ? matched.slice(window[0], window[1] + 1) : matched.slice(0, 1000);
      if (patch) for (const row of rows) Object.assign(row, patch);
      const aliased = (row: Row) => {
        const out: Row = { ...row };
        for (const [alias, column] of Object.entries(aliases)) out[alias] = row[column];
        return out;
      };
      return { data: rows.map(aliased), error: null };
    };
    const query: any = {
      select: (columns?: string) => {
        aliases = Object.fromEntries(
          (columns ?? "")
            .split(",")
            .map((c) => c.trim().split(":"))
            .filter((parts) => parts.length === 2)
        );
        return query;
      },
      update: (values: Row) => ((patch = values), query),
      eq: (key: string, value: unknown) => (filters.push((row) => row[key] === value), query),
      neq: (key: string, value: unknown) => (filters.push((row) => row[key] !== value), query),
      range: (from: number, to: number) => ((window = [from, to]), query),
      in: (key: string, values: unknown[]) => (filters.push((row) => values.includes(row[key])), query),
      contains: (key: string, values: unknown[]) =>
        (filters.push((row) => values.every((v) => (row[key] ?? []).includes(v))), query),
      order: () => query,
      maybeSingle: async () => {
        const r = result();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      single: async () => {
        const r = result();
        return { data: r.data?.[0] ?? null, error: r.error };
      },
      then: (resolve: (value: unknown) => unknown) => resolve(result())
    };
    return query;
  };
  return { from } as never;
}

const notToCanada = {
  kind: "none",
  conditions: [{ field: "customer.location.countryCode", op: "eq", value: "CA" }]
};

function salesRule(overrides: Row = {}): Row {
  return {
    id: "rule-1",
    companyId: "company-a",
    family: "sales",
    targetType: "item",
    active: true,
    name: "No Canada",
    severity: "error",
    message: "Not sold to Canada",
    surfaces: ["salesOrderLine", "quoteLine"],
    conditionAst: notToCanada,
    filteredItemTypes: [],
    filteredItemGroupIds: [],
    filteredItemMatchAll: false,
    appliesToAll: false,
    ...overrides
  };
}

function base(overrides: Record<string, Row[]> = {}): Record<string, Row[]> {
  return {
    enforcementRule: [salesRule()],
    enforcementRuleItemAssignment: [],
    enforcementRuleWorkCenterAssignment: [],
    item: [
      { id: "item-1", companyId: "company-a", type: "Part", replenishmentSystem: "Buy", itemTrackingType: "Inventory" },
      { id: "item-2", companyId: "company-a", type: "Material", replenishmentSystem: "Buy", itemTrackingType: "Inventory" }
    ],
    itemCost: [{ itemId: "item-1", companyId: "company-a", itemPostingGroupId: "group-1" }],
    customer: [{ id: "cust-1", companyId: "company-a", customerTypeId: null, customerStatusId: null, customFields: {} }],
    customerLocation: [
      { id: "loc-ca", companyId: "company-a", addressId: "addr-ca" },
      { id: "loc-mx", companyId: "company-a", addressId: "addr-mx" }
    ],
    address: [
      { id: "addr-ca", companyId: "company-a", countryCode: "CA" },
      { id: "addr-mx", companyId: "company-a", countryCode: "MX" }
    ],
    ...overrides
  };
}

const line = (itemId: string, lineId = "line-1") => ({ lineId, itemId, quantity: 1 });

describe("evaluateSalesRuleLines", () => {
  const check = (tables: Record<string, Row[]>, customerLocationId: string | null, lines = [line("item-1")]) =>
    evaluateSalesRuleLines({
      client: fakeClient(tables),
      companyId: "company-a",
      surface: "salesOrderLine",
      lines,
      customerId: "cust-1",
      customerLocationId
    });

  it("blocks a line shipped where the rule forbids, naming the line and the rule", async () => {
    expect(await check(base(), "loc-ca")).toEqual({
      violations: [{ ruleId: "rule-1", severity: "error", message: "Not sold to Canada", lineId: "line-1" }],
      ruleNames: { "rule-1": "No Canada" }
    });
  });

  it("passes a line shipped elsewhere", async () => {
    expect((await check(base(), "loc-mx")).violations).toEqual([]);
  });

  it("asks for the ship-to when the order has none, at the rule's severity", async () => {
    const { violations } = await check(base(), null);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toMatchObject({ ruleId: "rule-1", severity: "error", lineId: "line-1" });
  });

  it("reaches only the items its filters name, plus a pinned item", async () => {
    const tables = base({
      enforcementRule: [salesRule({ filteredItemTypes: ["Part"] })],
      enforcementRuleItemAssignment: [{ ruleId: "rule-1", itemId: "item-2", companyId: "company-a" }]
    });
    const unpinned = base({ enforcementRule: [salesRule({ filteredItemTypes: ["Part"] })] });
    const lines = [line("item-1", "a"), line("item-2", "b")];
    expect((await check(unpinned, "loc-ca", lines)).violations.map((v) => v.lineId)).toEqual(["a"]);
    expect((await check(tables, "loc-ca", lines)).violations.map((v) => v.lineId)).toEqual(["a", "b"]);
  });

  it("sees the item's custom fields from its type's row", async () => {
    const frozenOnly = salesRule({
      conditionAst: { kind: "all", conditions: [{ field: "item.customFields.frozen", op: "eq", value: true }] }
    });
    const tables = (frozen: boolean) =>
      base({
        enforcementRule: [frozenOnly],
        item: [{ id: "item-1", readableId: "P-1", companyId: "company-a", type: "Part" }],
        part: [{ id: "P-1", companyId: "company-a", customFields: { frozen } }]
      });
    expect((await check(tables(true), "loc-mx")).violations).toEqual([]);
    expect((await check(tables(false), "loc-mx")).violations.map((v) => v.ruleId)).toEqual(["rule-1"]);
  });

  it("finds a pin past the first thousand assignment rows", async () => {
    const pinsOfOthers = Array.from({ length: 1000 }, (_, i) => ({
      ruleId: "rule-1",
      itemId: "item-1",
      companyId: "company-a",
      n: i
    }));
    const tables = base({
      enforcementRule: [salesRule({ filteredItemTypes: ["Part"] })],
      enforcementRuleItemAssignment: [
        ...pinsOfOthers,
        { ruleId: "rule-1", itemId: "item-2", companyId: "company-a" }
      ]
    });
    const lines = [line("item-2", "b")];
    expect((await check(tables, "loc-ca", lines)).violations.map((v) => v.lineId)).toEqual(["b"]);
  });

  it("ignores an inactive rule, another company's, and one for another surface", async () => {
    const tables = base({
      enforcementRule: [
        salesRule({ id: "off", active: false }),
        salesRule({ id: "other", companyId: "company-b" }),
        salesRule({ id: "invoice", surfaces: ["salesInvoiceLine"] })
      ]
    });
    expect((await check(tables, "loc-ca")).violations).toEqual([]);
  });

  it("throws when the rules cannot be read, so the gate fails closed", async () => {
    await expect(
      evaluateSalesRuleLines({
        client: fakeClient(base(), ["enforcementRule"]),
        companyId: "company-a",
        surface: "salesOrderLine",
        lines: [line("item-1")],
        customerId: "cust-1",
        customerLocationId: "loc-ca"
      })
    ).rejects.toThrow();
  });
});

describe("resolveSalesOrderShipTo", () => {
  const order = (dropShipment: boolean, shipmentLocation: string | null) =>
    base({
      salesOrder: [{ id: "so-1", companyId: "company-a", customerId: "cust-1", customerLocationId: "loc-mx" }],
      salesOrderShipment: [
        { id: "so-1", companyId: "company-a", dropShipment, customerLocationId: shipmentLocation }
      ]
    });

  it("uses the drop-ship location, never the header's", async () => {
    expect(await resolveSalesOrderShipTo(fakeClient(order(true, "loc-ca")), "so-1", "company-a")).toEqual({
      customerId: "cust-1",
      customerLocationId: "loc-ca"
    });
    expect(await resolveSalesOrderShipTo(fakeClient(order(true, null)), "so-1", "company-a")).toEqual({
      customerId: "cust-1",
      customerLocationId: null
    });
  });

  it("uses the header's location for an order shipped by the company", async () => {
    expect(await resolveSalesOrderShipTo(fakeClient(order(false, "loc-ca")), "so-1", "company-a")).toEqual({
      customerId: "cust-1",
      customerLocationId: "loc-mx"
    });
  });
});

describe("evaluateSalesRulesForSalesDocument", () => {
  it("checks a quote line at each of its quantity breaks", async () => {
    const minimum = salesRule({
      id: "min",
      name: "Minimum 10",
      message: "At least 10",
      severity: "warn",
      surfaces: ["quoteLine"],
      conditionAst: { kind: "all", conditions: [{ field: "transaction.quantity", op: "gte", value: 10 }] }
    });
    const tables = base({
      enforcementRule: [minimum],
      quote: [{ id: "q-1", companyId: "company-a", customerId: "cust-1", customerLocationId: "loc-mx" }],
      quoteLine: [
        { id: "ql-1", companyId: "company-a", quoteId: "q-1", itemId: "item-1", quantity: [5, 20], status: "Not Started" },
        { id: "ql-2", companyId: "company-a", quoteId: "q-1", itemId: "item-1", quantity: [1], status: "No Quote" }
      ]
    });
    const result = await evaluateSalesRulesForSalesDocument({
      client: fakeClient(tables),
      companyId: "company-a",
      documentType: "quote",
      documentId: "q-1"
    });
    // ql-2 is No Quote: not offered, so its quantity 1 is never checked.
    expect(result.violations).toEqual([{ ruleId: "min", severity: "warn", message: "At least 10", lineId: "ql-1" }]);
  });
});

describe("evaluateLinesForSurface", () => {
  const workCenterRule = (appliesToAll: boolean) =>
    salesRule({
      id: "wc",
      family: "storage",
      targetType: "workCenter",
      name: "Active centers only",
      message: "Work center is inactive",
      surfaces: ["materialIssue"],
      appliesToAll,
      conditionAst: { kind: "all", conditions: [{ field: "workCenter.active", op: "eq", value: true }] }
    });
  const tables = (appliesToAll: boolean, pinned: string[] = []) =>
    base({
      enforcementRule: [workCenterRule(appliesToAll)],
      enforcementRuleWorkCenterAssignment: pinned.map((workCenterId) => ({
        ruleId: "wc",
        workCenterId,
        companyId: "company-a"
      })),
      workCenter: [{ id: "wc-off", companyId: "company-a", locationId: "l-1", active: false }]
    });
  const issue = (t: Record<string, Row[]>) =>
    evaluateLinesForSurface({
      client: fakeClient(t),
      companyId: "company-a",
      targetType: "workCenter",
      surface: "materialIssue",
      lines: [{ lineId: "op-1", itemId: "item-1", workCenterId: "wc-off", quantity: 1 }]
    });

  it("reaches every work center when it applies to all", async () => {
    expect((await issue(tables(true))).violations.map((v) => v.ruleId)).toEqual(["wc"]);
  });

  it("reaches only its pinned work centers otherwise", async () => {
    expect((await issue(tables(false))).violations).toEqual([]);
    expect((await issue(tables(false, ["wc-off"]))).violations.map((v) => v.ruleId)).toEqual(["wc"]);
  });
});

describe("evaluateLinesForSurface on a bin's storage types", () => {
  it("matches a rule on any of the bin's storage types, not only the first", async () => {
    const coldOnly = salesRule({
      id: "cold",
      family: "storage",
      name: "Cold bins only",
      message: "Store cold",
      surfaces: ["receipt"],
      conditionAst: { kind: "all", conditions: [{ field: "storageUnit.storageTypeId", op: "eq", value: "cold" }] }
    });
    const tables = (types: string[]) =>
      base({
        enforcementRule: [coldOnly],
        storageUnit: [{ id: "bin-1", companyId: "company-a", locationId: "l-1", storageTypeIds: types }]
      });
    const putaway = (types: string[]) =>
      evaluateLinesForSurface({
        client: fakeClient(tables(types)),
        companyId: "company-a",
        targetType: "item",
        surface: "receipt",
        lines: [{ lineId: "r-1", itemId: "item-1", storageUnitId: "bin-1", quantity: 1 }]
      });
    expect((await putaway(["hot", "cold"])).violations).toEqual([]);
    expect((await putaway(["hot"])).violations.map((v) => v.ruleId)).toEqual(["cold"]);
  });
});

describe("upsertEnforcementRule", () => {
  it("updates only a rule of this company and family", async () => {
    const tables = base({ enforcementRule: [salesRule({ companyId: "company-b" })] });
    const result = await upsertEnforcementRule(fakeClient(tables), "sales", "company-a", {
      id: "rule-1",
      name: "Renamed",
      updatedBy: "user-1"
    });
    expect(result.error).not.toBeNull();
    expect(tables.enforcementRule![0]!.name).toBe("No Canada");
  });
});
