// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import type { ExpandedClaims } from "@carbon/database/access";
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
import {
  getInboxSettings,
  listInboxAccounts,
  listInboxCaseTypes,
  listInboxTeam,
  returnCloseConversation
} from "./inbox.server";

const COMPANY = "co1";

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
  return { db, statements: () => sent };
}

function fakeSupabase(row: unknown = null) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    order: async () => ({ data: [], error: null }),
    maybeSingle: async () => ({ data: row, error: null })
  };
  return { from: () => chain } as never;
}

function userCtx(
  permissions: ExpandedClaims,
  userId = "u1",
  pg?: Kysely<KyselyDatabase>
) {
  return createServiceContext({
    actor: {
      type: "user",
      userId,
      permissions,
      role: "employee"
    },
    company: { id: COMPANY, groupId: "grp_1" },
    caller: fakeSupabase(),
    system: fakeSupabase(),
    pg: () => pg ?? recordingDatabase([]).db,
    kv: () => ({}) as never
  });
}

function claimsFor(
  page: string,
  level: "view" | "create" | "update" | "delete"
) {
  return {
    [page]: {
      view: level === "view" ? [COMPANY] : [],
      create: level === "create" ? [COMPANY] : [],
      update: level === "update" ? [COMPANY] : [],
      delete: level === "delete" ? [COMPANY] : []
    }
  };
}

describe("inboxModuleGate on shared lookups", () => {
  const lookups = [
    ["getInboxSettings", getInboxSettings],
    ["listInboxCaseTypes", listInboxCaseTypes],
    ["listInboxAccounts", listInboxAccounts],
    ["listInboxTeam", listInboxTeam]
  ] as const;

  it.each(lookups)(
    "%s admits View on conversations, direction or settings, and refuses none",
    async (_name, fn) => {
      for (const page of [
        "inbox.conversations",
        "inbox.direction",
        "inbox.settings"
      ]) {
        const ok = await fn(userCtx(claimsFor(page, "view")), {});
        expect(ok.error).toBeNull();
      }
      const denied = await fn(userCtx(claimsFor("sales.orders", "view")), {});
      expect(denied.error?.category).toBe("forbidden");
    }
  );
});

describe("returnCloseConversation", () => {
  const proposed = {
    id: "c1",
    channel: "Email",
    status: "Open",
    assignee: "u1",
    attendedBy: "Person",
    counterparty: null,
    customerId: null,
    isSpam: false,
    followUpDate: null,
    followUpSetBy: null,
    closeProposedAt: "2026-12-02T10:00:00Z",
    closeProposedBy: "u2"
  };

  it("refuses with forbidden when caller is neither proposer nor direction Edit", async () => {
    const { db } = recordingDatabase([[proposed]]);
    const perms = {
      ...claimsFor("inbox.conversations", "update"),
      ...claimsFor("inbox.direction", "view")
    };
    const result = await returnCloseConversation(userCtx(perms, "u1", db), {
      conversationId: "c1"
    });
    expect(result.error?.category).toBe("forbidden");
  });

  it("admits the proposer without inbox.direction Edit", async () => {
    const { db } = recordingDatabase([
      [{ ...proposed, closeProposedBy: "u1" }],
      [{ id: "c1" }],
      []
    ]);
    const perms = claimsFor("inbox.conversations", "update");
    const result = await returnCloseConversation(userCtx(perms, "u1", db), {
      conversationId: "c1"
    });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ moved: ["c1"], skipped: [] });
  });

  it("admits an authorizer with inbox.direction Edit", async () => {
    const { db } = recordingDatabase([[proposed], [{ id: "c1" }], []]);
    const perms = {
      ...claimsFor("inbox.conversations", "update"),
      ...claimsFor("inbox.direction", "update")
    };
    const result = await returnCloseConversation(userCtx(perms, "u1", db), {
      conversationId: "c1"
    });
    expect(result.error).toBeNull();
    expect(result.data).toEqual({ moved: ["c1"], skipped: [] });
  });
});
