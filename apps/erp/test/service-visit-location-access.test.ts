// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import { expect, it, vi } from "vitest";
import { pageClaims } from "./page-claims";

import { getServiceVisit } from "../app/modules/service/service.server";

type Row = Record<string, unknown>;

// An in-memory caller client: rows it holds are the rows row-level security
// lets this caller see, so a visit it cannot see is simply absent.
function callerClient(tables: Record<string, Row[]>) {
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
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return builder;
        },
        range(from: number, to: number) {
          window = [from, to];
          return builder;
        },
        async single() {
          const found = rows();
          return found.length === 1
            ? { data: found[0], error: null }
            : { data: null, error: { code: "PGRST116", message: "no row" } };
        },
        then: (resolve: (value: unknown) => unknown) =>
          resolve({ data: rows(), error: null })
      };
      return builder;
    }
  };
}

it("never reads privileged historical location when the caller cannot see the visit", async () => {
  const systemDatabase = vi.fn(() => { throw new Error("must not read privileged location"); });
  const ctx = createServiceContext({
    actor: { type: "user", userId: "u1", role: "employee", permissions: pageClaims({
      "service.visits": { view: ["c1"], create: [], update: [], delete: [] }
    }) },
    company: { id: "c1", groupId: "g1" },
    caller: callerClient({
      serviceVisit: [{ id: "visible-visit", companyId: "c1" }],
      serviceVisitPiece: [],
      serviceVisitEvent: []
    }) as never, system: () => ({}) as never, pg: systemDatabase as never,
    kv: () => ({}) as never
  });
  const result = await getServiceVisit(ctx, { serviceVisitId: "other-visit" });
  expect(result.error).toBeTruthy();
  expect(systemDatabase).not.toHaveBeenCalled();
});
