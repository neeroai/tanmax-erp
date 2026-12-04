// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { expect, it } from "vitest";
import { pageClaims } from "./page-claims";

import { getServiceVisitTypes, getVisitTypesForSettings } from "../app/modules/service/service.server";

// A system database that answers "the company already has types", so the
// seed reads once and writes nothing; `queries` is every statement it ran.
function systemDatabase() {
  const queries: string[] = [];
  const driver = new DummyDriver();
  const connection = {
    async executeQuery(query: { sql: string }) {
      queries.push(query.sql);
      return { rows: [{ id: "type-a" }] };
    },
    async *streamQuery() {}
  };
  driver.acquireConnection = async () => connection as never;
  const db = new Kysely<never>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => driver,
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });
  return { db, queries };
}

const typeRows = { serviceVisitType: [{ companyId: "c1", row: { id: "type-a" } }] };
// An in-memory caller client holding each company's visit types.
function callerClient(tables: Record<string, Array<{ companyId: string; row: Record<string, unknown> }>>) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let window: [number, number] | null = null;
      const rows = () => {
        const found = (tables[table] ?? [])
          .filter(({ companyId }) =>
            filters.every(([column, value]) => column !== "companyId" || companyId === value)
          )
          .map(({ row }) => row);
        return window ? found.slice(window[0], window[1] + 1) : found;
      };
      const builder = {
        select: () => builder,
        order: () => builder,
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        range(from: number, to: number) {
          window = [from, to];
          return builder;
        },
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: rows(), error: null })
      };
      return builder;
    }
  };
}

const database = systemDatabase();

function context(page: "service.visits" | "service.visitTypes") {
  return createServiceContext({
    actor: { type: "user", userId: "u1", role: "employee", permissions: pageClaims({
      [page]: { view: ["c1"], create: [], update: [], delete: [] }
    }) },
    company: { id: "c1", groupId: "g1" },
    caller: callerClient(typeRows) as never, system: () => ({}) as never, pg: () => database.db as never,
    kv: () => ({}) as never
  });
}

it("admits type settings only with the exact page permission and retains the agenda read", async () => {
  const visitsOnly = context("service.visits");
  const typesOnly = context("service.visitTypes");
  expect((await getVisitTypesForSettings(visitsOnly, {})).error?.category).toBe("forbidden");
  expect(database.queries).toEqual([]);
  expect((await getVisitTypesForSettings(typesOnly, {})).data).toEqual([{ id: "type-a" }]);
  expect((await getServiceVisitTypes(visitsOnly, {})).data).toEqual([{ id: "type-a" }]);
});
