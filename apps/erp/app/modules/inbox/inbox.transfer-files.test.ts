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
import { transferValidator } from "./inbox.models";
import { forwardConversationFiles, transfer } from "./inbox.service";
import { forwardDraft } from "./inbox.utils";

/** Answers each statement with the rows of the first rule whose text it contains. */
function answeringDatabase(rules: [string, unknown[]][]) {
  const sent: CompiledQuery[] = [];
  class AnsweringDriver extends DummyDriver {
    override async acquireConnection(): Promise<DatabaseConnection> {
      return {
        executeQuery: async <R>(
          query: CompiledQuery
        ): Promise<QueryResult<R>> => {
          sent.push(query);
          const rule = rules.find(([part]) => query.sql.includes(part));
          return { rows: (rule?.[1] ?? []) as R[] };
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
      createDriver: () => new AnsweringDriver(),
      createIntrospector: (k) => new PostgresIntrospector(k),
      createQueryCompiler: () => new PostgresQueryCompiler()
    }
  });
  return {
    db,
    inserted: (table: string) =>
      sent.filter((s) => s.sql.startsWith(`insert into "${table}"`))
  };
}

function memoryStorage() {
  const stored = new Set<string>();
  const buckets: string[] = [];
  const bucket = {
    upload: async (path: string) => {
      stored.add(path);
      return { data: { path }, error: null };
    },
    copy: async (_from: string, to: string) => {
      stored.add(to);
      return { data: { path: to }, error: null };
    },
    remove: async (paths: string[]) => {
      for (const p of paths) stored.delete(p);
      return { data: [], error: null };
    }
  };
  return {
    stored,
    buckets,
    client: {
      storage: {
        from: (name: string) => {
          buckets.push(name);
          return bucket;
        }
      }
    } as never
  };
}

const who = { companyId: "co1", userId: "u1" };
const file = (name: string, bytes = 3) => ({
  name,
  contentType: "application/pdf",
  data: new Uint8Array(bytes)
});

describe("transfer with files", () => {
  const rules = (moved: unknown[]): [string, unknown[]][] => [
    ["select id('in')", [{ id: "in1" }]],
    ['update "inboxConversation"', moved],
    ["for update", [{ id: "c1", assignee: "u1" }]],
    ['from "employee"', [{ id: "u2" }]]
  ];

  it("keeps the files on the note the new assignee reads", async () => {
    const { db, inserted } = answeringDatabase(rules([{ id: "c1" }]));
    const { stored, buckets, client } = memoryStorage();
    const r = await transfer(
      db,
      {
        ...who,
        conversationId: "c1",
        assignee: "u2",
        note: "Please quote",
        files: [file("plan.pdf")]
      },
      client
    );
    expect(r.error).toBeNull();
    expect(buckets).toEqual(["co1"]);
    expect(stored).toEqual(new Set(["co1/inbox/c1/in1/plan.pdf"]));
    expect(inserted("inboxNote")[0]?.parameters).toEqual(
      expect.arrayContaining(["in1", "c1", "Please quote", "u1"])
    );
    expect(inserted("inboxAttachment")[0]?.parameters).toEqual(
      expect.arrayContaining(["in1", "plan.pdf", "co1/inbox/c1/in1/plan.pdf"])
    );
  });

  it("removes the files when the ticket did not move", async () => {
    const { db, inserted } = answeringDatabase(rules([]));
    const { stored, client } = memoryStorage();
    await transfer(
      db,
      {
        ...who,
        conversationId: "c1",
        assignee: "u2",
        note: "Please quote",
        files: [file("plan.pdf")]
      },
      client
    );
    expect(stored.size).toBe(0);
    expect(inserted("inboxNote")).toHaveLength(0);
  });

  it("refuses files over the limit before it moves the ticket", async () => {
    const { db, inserted } = answeringDatabase(rules([{ id: "c1" }]));
    const { stored, client } = memoryStorage();
    const r = await transfer(
      db,
      {
        ...who,
        conversationId: "c1",
        assignee: "u2",
        note: "Please quote",
        files: [file("plan.pdf", 21 * 1024 * 1024)]
      },
      client
    );
    expect(r.error).not.toBeNull();
    expect(stored.size).toBe(0);
    expect(inserted("inboxEvent")).toHaveLength(0);
  });

  it("asks for the reason", () => {
    const input = { conversationId: "c1", assignee: "u2" };
    expect(transferValidator.safeParse(input).success).toBe(false);
    expect(
      transferValidator.safeParse({ ...input, note: " ok " }).success
    ).toBe(false);
    expect(
      transferValidator.safeParse({ ...input, note: "Please quote" }).success
    ).toBe(true);
  });
});

describe("forward files", () => {
  it("leaves a note in both conversations", async () => {
    const { db, inserted } = answeringDatabase([
      ["select id('ic')", [{ id: "ic2" }]],
      ["select id('im')", [{ id: "im2" }]],
      [
        'from "inboxAttachment"',
        [
          {
            id: "a1",
            name: "plan.pdf",
            contentType: "application/pdf",
            size: 3,
            storagePath: "co1/inbox/c1/m1/plan.pdf"
          }
        ]
      ],
      ['from "inboxAccount"', [{ address: "sales@company.example" }]],
      ['insert into "inboxConversation"', [{ ticketNumber: 25 }]],
      ['insert into "inboxMessage"', [{ sendAt: "2026-12-02T10:00:00Z" }]],
      ['from "inboxConversation"', [{ ticketNumber: 21 }]]
    ]);
    const { buckets, client } = memoryStorage();
    const r = await forwardConversationFiles(db, client, {
      ...who,
      conversationId: "c1",
      attachmentIds: ["a1"],
      to: ["orders@customer.example"],
      subject: "Plans",
      body: "Here"
    });
    expect(buckets).toEqual(["co1"]);
    expect(r.data).toMatchObject({ conversationId: "ic2", ticketNumber: 25 });
    const notes = inserted("inboxNote")[0]?.parameters ?? [];
    expect(notes).toEqual(
      expect.arrayContaining([
        "c1",
        "#25 → orders@customer.example: plan.pdf",
        "ic2",
        "#21"
      ])
    );
  });

  it("refuses forwarding a path outside the company prefix", async () => {
    const { db } = answeringDatabase([
      ["select id('ic')", [{ id: "ic2" }]],
      ["select id('im')", [{ id: "im2" }]],
      [
        'from "inboxAttachment"',
        [
          {
            id: "a1",
            name: "plan.pdf",
            contentType: "application/pdf",
            size: 3,
            storagePath: "co2/inbox/c1/m1/plan.pdf"
          }
        ]
      ],
      ['from "inboxAccount"', [{ address: "sales@company.example" }]],
      ['from "inboxConversation"', [{ ticketNumber: 21 }]]
    ]);
    const { stored, client } = memoryStorage();
    const r = await forwardConversationFiles(db, client, {
      ...who,
      conversationId: "c1",
      attachmentIds: ["a1"],
      to: ["orders@customer.example"],
      subject: "Plans",
      body: "Here"
    });
    expect(r.error?.status).toBe(422);
    expect(stored.size).toBe(0);
  });

  it("proposes the subject from the contact and the files", () => {
    expect(
      forwardDraft({ contact: "Ana", files: ["plan.pdf"], countLabel: "1" })
    ).toBe("Ana: plan.pdf");
    expect(
      forwardDraft({
        contact: "Ana",
        files: ["plan.pdf", "photo.jpg"],
        countLabel: "2 files"
      })
    ).toBe("Ana: 2 files");
  });
});
