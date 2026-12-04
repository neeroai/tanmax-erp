// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import { sql } from "kysely";
import { expect, vi } from "vitest";
import { pageClaims } from "../page-claims";
import { alwaysPostFixture, seed } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

vi.mock("@tanmax/plataforma/approvals.server", async (original) => ({
  ...await original<typeof import("@tanmax/plataforma/approvals.server")>(),
  canApproveRequest: async () => false,
  isApprovalRequired: async () => false
}));

// An in-memory client: the visit it holds is the one this caller may read, and
// no approval request exists for it.
function client(companyId: string) {
  const tables: Record<string, Array<Record<string, unknown>>> = {
    serviceVisit: [{ id: "synthetic", companyId, salesOrderId: null, locationSnapshot: null, destination: null }]
  };
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let window: [number, number] | null = null;
      const rows = () => {
        const found = (tables[table] ?? []).filter((row) =>
          filters.every(([column, value]) => row[column] === value)
        );
        return window ? found.slice(window[0], window[1] + 1) : found;
      };
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        range(from: number, to: number) {
          window = [from, to];
          return builder;
        },
        async single() {
          return { data: rows()[0] ?? null, error: null };
        },
        async maybeSingle() {
          return { data: rows()[0] ?? null, error: null };
        },
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: rows(), error: null })
      };
      return builder;
    }
  };
}

import { getServiceVisit } from "../../app/modules/service/service.server";

databaseTest("detail exposes review ability only to active company Admin employees", async () => {
  const f = await alwaysPostFixture();
  const admin = crypto.randomUUID(), tech = crypto.randomUUID(), inactive = crypto.randomUUID();
  const adminType = `${f.prefix}-admin`, techType = `${f.prefix}-tech`;
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      await sql`INSERT INTO "user" (id,email) VALUES (${admin},${`${admin}@synthetic.invalid`}),(${tech},${`${tech}@synthetic.invalid`}),(${inactive},${`${inactive}@synthetic.invalid`})`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (${adminType},'Admin',${f.companyId},'Admin'),(${techType},'Tech',${f.companyId},NULL)`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES
        (${admin},${f.companyId},${adminType},true),(${tech},${f.companyId},${techType},true),(${inactive},${f.companyId},${adminType},false)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES
        (${admin},${f.companyId},'employee'),(${tech},${f.companyId},'employee'),(${inactive},${f.companyId},'employee')`.execute(trx);
      await sql`SET LOCAL session_replication_role=origin`.execute(trx);
    });
    const context = (userId: string) => createServiceContext({
      actor: { type: "user", userId, role: "employee", permissions: pageClaims({
        "service.visits": { view: [f.companyId], create: [], update: [], delete: [] }
      }) },
      company: { id: f.companyId, groupId: f.groupId }, caller: client(f.companyId) as never,
      system: () => client(f.companyId) as never, pg: () => f.db as never, kv: () => ({}) as never
    });
    expect((await getServiceVisit(context(admin), { serviceVisitId: "synthetic" })).data?.canReview).toBe(true);
    expect((await getServiceVisit(context(tech), { serviceVisitId: "synthetic" })).data?.canReview).toBe(false);
    expect((await getServiceVisit(context(inactive), { serviceVisitId: "synthetic" })).data?.canReview).toBe(false);
  } finally {
    await f.cleanup();
  }
});
