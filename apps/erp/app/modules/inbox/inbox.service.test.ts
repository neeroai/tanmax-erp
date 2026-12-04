// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { KyselyDatabase } from "@carbon/database/client";
import {
  type CompiledQuery,
  type DatabaseConnection,
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
  type QueryResult
} from "kysely";
import { describe, expect, it } from "vitest";
import { closeConversations } from "./inbox.service";

/** Kysely over a wire that records each statement and answers with the next scripted rows. */
function recordingDatabase(results: unknown[][]) {
  const sent: CompiledQuery[] = [];
  class RecordingDriver extends DummyDriver {
    override async acquireConnection(): Promise<DatabaseConnection> {
      return {
        executeQuery: async <R>(
          query: CompiledQuery
        ): Promise<QueryResult<R>> => {
          sent.push(query);
          return { rows: (results.shift() ?? []) as R[] };
        },
        // oxlint-disable-next-line require-yield -- never streamed
        streamQuery: async function* () {
          throw new Error("not streamed");
        }
      };
    }
  }
  const db = new Kysely<KyselyDatabase>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new RecordingDriver(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });
  return {
    db,
    statements: () =>
      sent.map((q) => ({ sql: q.sql, parameters: q.parameters }))
  };
}

const row = (
  id: string,
  channel: "Email" | "Internal",
  assignee: string | null
) => ({
  id,
  channel,
  status: "Open",
  assignee,
  attendedBy: "Person",
  counterparty: null,
  customerId: null,
  isSpam: false,
  followUpDate: null,
  followUpSetBy: null,
  closeProposedAt: null
});

describe("closeConversations", () => {
  const base = {
    companyId: "co1",
    userId: "u1",
    ids: ["c1", "c2"],
    settings: { onlyAuthorizerCloses: true }
  };

  it("locks and updates only open rows of the company, and counts what the UPDATE returned", async () => {
    const { db, statements } = recordingDatabase([
      [row("c1", "Email", null), row("c2", "Email", null)],
      [{ id: "c1" }],
      []
    ]);
    const result = await closeConversations(db, {
      ...base,
      actor: { userId: "u1", direction: "Edit" }
    });
    expect(result).toEqual({
      data: { moved: ["c1"], skipped: ["c2"] },
      error: null
    });
    const [lock, update, events] = statements().filter(
      (s) => !/^(begin|commit)/i.test(s.sql)
    );
    expect(lock.sql).toContain('"companyId" = $1');
    expect(lock.sql).toContain('"status" = $');
    expect(lock.sql).toMatch(/for update$/);
    expect(update.sql).toMatch(
      /^update "inboxConversation" set "status" = \$1/
    );
    expect(update.sql).toContain('"companyId" = $');
    expect(update.sql).toContain('"status" = $');
    expect(update.parameters).toContain("co1");
    expect(update.parameters).toContain("Open");
    expect(events.sql).toMatch(/^insert into "inboxEvent"/);
  });

  it("leaves rows the actor may not close out of the UPDATE", async () => {
    const { db, statements } = recordingDatabase([
      [row("c1", "Email", "u1"), row("c2", "Internal", "u1")],
      [{ id: "c2" }],
      []
    ]);
    const result = await closeConversations(db, {
      ...base,
      actor: { userId: "u1", direction: "None" }
    });
    expect(result.data).toEqual({ moved: ["c2"], skipped: ["c1"] });
    const update = statements().find((s) => s.sql.startsWith("update"));
    expect(update?.parameters).toContain("c2");
    expect(update?.parameters).not.toContain("c1");
  });
});
