// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  type DatabaseConnection,
  type Driver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult
} from "kysely";
import { describe, expect, it } from "vitest";
import {
  approveRequest,
  canApproveRequest,
  coveringRule,
  rejectRequest,
  upsertApprovalRule
} from "./approvals.server";

type Sent = { sql: string; params: readonly unknown[] };
type Answer = { rows?: unknown[]; affected?: bigint };

/** A Kysely on a scripted Postgres connection: every statement is logged, `answer` scripts the rows. */
function pg(answer: (sql: string, params: readonly unknown[]) => Answer) {
  const log: Sent[] = [];
  const connection: DatabaseConnection = {
    async executeQuery(query) {
      log.push({ sql: query.sql, params: query.parameters });
      const reply = answer(query.sql, query.parameters);
      return { rows: reply.rows ?? [], numAffectedRows: reply.affected } as QueryResult<never>;
    },
    async *streamQuery() {}
  };
  const mark = (sql: string) => async () => {
    log.push({ sql, params: [] });
  };
  const driver: Driver = {
    init: async () => {},
    acquireConnection: async () => connection,
    beginTransaction: mark("BEGIN"),
    commitTransaction: mark("COMMIT"),
    rollbackTransaction: mark("ROLLBACK"),
    releaseConnection: async () => {},
    destroy: async () => {}
  };
  const db = new Kysely<never>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });
  return { db: db as never, log };
}

const pendingPo = {
  id: "req-1",
  companyId: "company-a",
  documentType: "purchaseOrder",
  documentId: "po-1",
  status: "Pending"
};

/** The default happy script for a purchase order approval; `over` replaces one answer by a match on the SQL. */
function poScript(over: Record<string, Answer> = {}) {
  return (sql: string): Answer => {
    for (const [needle, reply] of Object.entries(over)) if (sql.includes(needle)) return reply;
    if (sql.startsWith('select "id", "companyId"')) return { rows: [pendingPo] };
    if (sql.includes('from "user"')) return { rows: [{ signaturePath: null }] };
    if (sql.includes('from "companySettings"')) {
      return { rows: [{ requirePurchaseOrderApprovalSignature: false }] };
    }
    if (sql.includes('from "purchaseOrderLine"')) {
      return {
        rows: [{ purchaseOrderLineType: "Part", invoicedComplete: false, receivedComplete: false }]
      };
    }
    if (sql.startsWith('update "purchaseOrder"')) return { affected: BigInt(1) };
    if (sql.startsWith('update "approvalRequest"')) return { affected: BigInt(1) };
    return {};
  };
}

const updates = (log: Sent[]) => log.filter((s) => s.sql.startsWith("update"));

describe("coveringRule", () => {
  const rule = (id: string, lowerBoundAmount: number, enabled = true) =>
    ({ id, documentType: "purchaseOrder", lowerBoundAmount, enabled }) as never;
  const tiers = [rule("t10k", 10_000), rule("t1k", 1_000), rule("off", 5_000, false)];

  it("takes the tier whose lower bound is the highest at or below the amount", () => {
    expect(coveringRule(tiers, "purchaseOrder", 999)).toBeNull();
    expect(coveringRule(tiers, "purchaseOrder", 1_000)?.id).toBe("t1k");
    expect(coveringRule(tiers, "purchaseOrder", 9_999.99)?.id).toBe("t1k");
    expect(coveringRule(tiers, "purchaseOrder", 10_000)?.id).toBe("t10k");
  });

  it("ignores a disabled rule, and an amount that is not a number takes the highest tier", () => {
    expect(coveringRule(tiers, "purchaseOrder", 6_000)?.id).toBe("t1k");
    expect(coveringRule(tiers, "purchaseOrder", Number.NaN)?.id).toBe("t10k");
  });

  it("without an amount, or for an amount-less type, any enabled rule covers", () => {
    expect(coveringRule(tiers, "purchaseOrder")?.id).toBe("t1k");
    const supplier = [{ id: "s", documentType: "supplier", lowerBoundAmount: 0, enabled: true }] as never;
    expect(coveringRule(supplier, "supplier", 1)?.id).toBe("s");
    expect(coveringRule(supplier, "qualityDocument")).toBeNull();
  });
});

describe("approveRequest", () => {
  it("locks the request, releases the order from Needs Approval to its status from the lines, and commits", async () => {
    const { db, log } = pg(poScript());
    const result = await approveRequest(db, "req-1", "user-1", "ok");
    expect(result.error).toBeNull();
    expect(log[0]!.sql).toBe("BEGIN");
    expect(log[1]!.sql).toMatch(/for update$/);
    const [order, request] = updates(log);
    expect(order!.sql).toContain('"status" = $');
    expect(order!.params).toEqual(
      expect.arrayContaining(["To Receive and Invoice", "po-1", "company-a", "Needs Approval"])
    );
    expect(request!.params).toEqual(expect.arrayContaining(["Approved", "user-1", "ok", "req-1", "Pending"]));
    expect(log.at(-1)!.sql).toBe("COMMIT");
  });

  it("refuses a purchase order approver without a signature when the company requires one, writing nothing", async () => {
    const { db, log } = pg(
      poScript({ 'from "companySettings"': { rows: [{ requirePurchaseOrderApprovalSignature: true }] } })
    );
    const result = await approveRequest(db, "req-1", "user-1");
    expect(result.error?.code).toBe("signature-required");
    expect(updates(log)).toHaveLength(0);
    expect(log.at(-1)!.sql).toBe("ROLLBACK");
  });

  it("copies the approver's own signature, never a path in someone else's folder", async () => {
    const own = pg(poScript({ 'from "user"': { rows: [{ signaturePath: "user-1/sig.png" }] } }));
    await approveRequest(own.db, "req-1", "user-1");
    expect(updates(own.log)[1]!.params).toContain("user-1/sig.png");

    const other = pg(poScript({ 'from "user"': { rows: [{ signaturePath: "user-2/sig.png" }] } }));
    await approveRequest(other.db, "req-1", "user-1");
    expect(updates(other.log)[1]!.params).not.toContain("user-2/sig.png");
  });

  it("refuses a request already decided, so a second click decides nothing", async () => {
    const { db, log } = pg(poScript({ 'select "id", "companyId"': { rows: [{ ...pendingPo, status: "Approved" }] } }));
    const result = await approveRequest(db, "req-1", "user-1");
    expect(result.error?.code).toBe("not-pending");
    expect(updates(log)).toHaveLength(0);
  });

  it("refuses when the order left Needs Approval, and leaves the request pending", async () => {
    const { db, log } = pg(poScript({ 'update "purchaseOrder"': { affected: BigInt(0) } }));
    const result = await approveRequest(db, "req-1", "user-1");
    expect(result.error?.message).toMatch(/no longer waiting/);
    expect(updates(log).map((s) => s.sql.split(" ")[1])).toEqual(['"purchaseOrder"']);
    expect(log.at(-1)!.sql).toBe("ROLLBACK");
  });

  it("refuses a force-delete request: an Admin decides it in the ERP", async () => {
    const { db } = pg(
      poScript({ 'select "id", "companyId"': { rows: [{ ...pendingPo, documentType: "purchaseOrderForceDelete" }] } })
    );
    expect((await approveRequest(db, "req-1", "user-1")).error?.code).toBe("admin-decided");
  });
});

describe("rejectRequest", () => {
  it("leaves a change notice at Engineering Complete and records the rejection", async () => {
    const { db, log } = pg(
      poScript({ 'select "id", "companyId"': { rows: [{ ...pendingPo, documentType: "changeOrder" }] } })
    );
    const result = await rejectRequest(db, "req-1", "user-1", "not yet");
    expect(result.error).toBeNull();
    const writes = updates(log);
    expect(writes).toHaveLength(1);
    expect(writes[0]!.sql).toContain('update "approvalRequest"');
    expect(writes[0]!.params).toEqual(expect.arrayContaining(["Rejected", "not yet"]));
  });

  it("joins the caller's transaction instead of opening its own", async () => {
    const { db, log } = pg(poScript());
    await (db as Kysely<never>).transaction().execute((trx) => rejectRequest(trx as never, "req-1", "user-1"));
    expect(log.filter((s) => s.sql === "BEGIN")).toHaveLength(1);
    expect(updates(log)[0]!.params).toEqual(expect.arrayContaining(["Rejected", "Needs Approval"]));
  });
});

/** A supabase-js stand-in: `answer(table, ops)` gives each awaited query its result; every query is logged. */
function supabase(answer: (table: string, ops: string[][]) => { data: unknown; error: unknown }) {
  const queries: { table: string; ops: string[][] }[] = [];
  const from = (table: string) => {
    const ops: string[][] = [];
    queries.push({ table, ops });
    const builder: any = new Proxy(
      {},
      {
        get: (_t, prop: string) => {
          if (prop === "then") {
            const result = answer(table, ops);
            return (resolve: (v: unknown) => void) => resolve(result);
          }
          return (...args: unknown[]) => {
            ops.push([prop, ...args.map((a) => (typeof a === "string" ? a : JSON.stringify(a)))]);
            return builder;
          };
        }
      }
    );
    return builder;
  };
  const rpc = async () => ({ data: [], error: null });
  return { client: { from, rpc } as never, queries };
}

describe("upsertApprovalRule", () => {
  const base = {
    companyId: "company-a",
    enabled: true,
    approverGroupIds: [],
    defaultApproverId: "user-1",
    createdBy: "user-1"
  };

  it("refuses a second rule for an amount-less type before writing", async () => {
    const { client, queries } = supabase((table) =>
      table === "approvalRule" ? { data: [{ id: "r1", lowerBoundAmount: 0 }], error: null } : { data: null, error: null }
    );
    const result = await upsertApprovalRule(client, { ...base, documentType: "supplier" });
    expect(result.error?.message).toMatch(/already has a rule/);
    expect(queries.some((q) => q.ops.some(([op]) => op === "insert"))).toBe(false);
  });

  it("refuses a second purchase order tier at the same lower bound", async () => {
    const { client } = supabase((table) =>
      table === "approvalRule" ? { data: [{ id: "r1", lowerBoundAmount: 5000 }], error: null } : { data: null, error: null }
    );
    const result = await upsertApprovalRule(client, {
      ...base,
      documentType: "purchaseOrder",
      lowerBoundAmount: 5000
    });
    expect(result.error?.message).toMatch(/already starts at this amount/);
  });

  it("refuses a default approver who is not an active employee of the company", async () => {
    const { client } = supabase((table) => ({ data: table === "approvalRule" ? [] : null, error: null }));
    const result = await upsertApprovalRule(client, { ...base, documentType: "purchaseOrder" });
    expect(result.error?.message).toMatch(/active employee/);
  });

  it("updates only the caller's company's rule", async () => {
    const { client, queries } = supabase((table) =>
      table === "approvalRule" ? { data: [], error: null } : { data: { id: "user-1" }, error: null }
    );
    await upsertApprovalRule(client, {
      ...base,
      id: "r9",
      documentType: "qualityDocument",
      updatedBy: "user-1"
    });
    const update = queries.find((q) => q.ops.some(([op]) => op === "update"))!;
    expect(update.ops).toEqual(
      expect.arrayContaining([
        ["eq", "id", "r9"],
        ["eq", "companyId", "company-a"]
      ])
    );
  });
});

describe("canApproveRequest", () => {
  const request = { amount: 500, documentType: "purchaseOrder", companyId: "company-a" };

  it("refuses someone who is not an active employee of the company", async () => {
    const { client } = supabase(() => ({ data: [], error: null }));
    expect(await canApproveRequest(client, request, "outsider")).toBe(false);
  });

  it("lets the covering rule's default approver decide, not a lower tier's", async () => {
    const rules = [
      { id: "low", documentType: "purchaseOrder", lowerBoundAmount: 0, enabled: true, defaultApproverId: "clerk", approverGroupIds: [] },
      { id: "high", documentType: "purchaseOrder", lowerBoundAmount: 1000, enabled: true, defaultApproverId: "boss", approverGroupIds: [] }
    ];
    const { client } = supabase((table, ops) => {
      if (table === "approvalRule") return { data: rules, error: null };
      const id = ops.find(([op, col]) => op === "in" && col === "id")?.[2] ?? "[]";
      return { data: (JSON.parse(id) as string[]).map((x) => ({ id: x })), error: null };
    });
    const big = { ...request, amount: 5000 };
    expect(await canApproveRequest(client, big, "boss")).toBe(true);
    expect(await canApproveRequest(client, big, "clerk")).toBe(false);
  });

  it("hands a request no enabled rule covers to an Admin, and fails closed on a read error", async () => {
    const admin = supabase((table, ops) => {
      if (table === "approvalRule") return { data: [], error: null };
      const isAdminRead = ops.some(([op, col]) => op === "eq" && col === "employeeType.systemType");
      return { data: isAdminRead ? [{ id: "admin-1" }] : [{ id: "admin-1" }], error: null };
    });
    expect(await canApproveRequest(admin.client, request, "admin-1")).toBe(true);

    const broken = supabase((table) =>
      table === "approvalRule" ? { data: null, error: { message: "boom" } } : { data: [{ id: "u" }], error: null }
    );
    expect(await canApproveRequest(broken.client, request, "u")).toBe(false);
  });
});
