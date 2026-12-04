// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler
} from "kysely";
import { describe, expect, it, vi } from "vitest";
import { storeAgentReplies } from "./inbox-agent";

vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: vi.fn()
}));

describe("storeAgentReplies", () => {
  it("gives each reply of a turn its own time, so the thread keeps their order", async () => {
    const queries: { sql: string; parameters: readonly unknown[] }[] = [];
    const db = new Kysely<any>({
      dialect: {
        createAdapter: () => new PostgresAdapter(),
        createDriver: () => new DummyDriver(),
        createIntrospector: (k) => new PostgresIntrospector(k),
        createQueryCompiler: () => new PostgresQueryCompiler()
      },
      log: (event) => {
        queries.push({
          sql: event.query.sql,
          parameters: event.query.parameters
        });
      }
    });
    await storeAgentReplies(db as never, {
      companyId: "co1",
      conversationId: "c1",
      messageId: "m1",
      phone: "5215512345678",
      replies: ["AVISO", "Hola"]
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]?.sql).toContain('"receivedAt"');
    const steps = queries[0]?.sql.match(
      /now\(\) \+ make_interval\(secs => \$\d+::float8 \/ 1000\)/g
    );
    expect(steps).toHaveLength(2);
    expect(queries[0]?.parameters).toEqual(expect.arrayContaining([0, 1]));
  });
});
