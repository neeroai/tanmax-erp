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
import { deleteNote, sendReply, undoReply } from "./inbox.service";
import { MAX_REPLY_ATTACHMENT_BYTES } from "./inbox.utils";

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
      sent
        .filter((q) => !/^(begin|commit|rollback)/i.test(q.sql))
        .map((q) => ({ sql: q.sql, parameters: q.parameters }))
  };
}

const who = {
  companyId: "co1",
  userId: "u1",
  conversationId: "c1",
  messageId: "m1"
};

const lockedConversation = { id: "c1", status: "Closed", closedBy: "u1" };
const closedRow = {
  id: "c1",
  channel: "Email",
  status: "Closed",
  assignee: null,
  attendedBy: "Person",
  counterparty: null,
  customerId: null,
  isSpam: false,
  followUpDate: null,
  followUpSetBy: null,
  closeProposedAt: null,
  closeProposedBy: null
};

describe("undoReply after «Send and close»", () => {
  it("cancels the reply and reopens the ticket that same send closed, in one transaction", async () => {
    const { db, statements } = recordingDatabase([
      [lockedConversation],
      [{ id: "m1" }],
      [
        {
          id: "e1",
          type: "Closed",
          data: { from: "Open", to: "Closed", viaMessageId: "m1" }
        }
      ],
      [closedRow],
      [{ id: "c1" }],
      []
    ]);
    const result = await undoReply(db, who);
    expect(result).toEqual({
      data: { id: "m1", reopened: true },
      error: null
    });
    const sql = statements().map((s) => s.sql);
    expect(sql[0]).toMatch(/^select .*from "inboxConversation".* for update$/);
    expect(sql[1]).toMatch(/^update "inboxMessage" set "deliveryStatus"/);
    expect(sql[2]).toMatch(/^select .*from "inboxEvent"/);
    expect(statements()[2].parameters).toContain("co1");
    expect(sql[4]).toMatch(/^update "inboxConversation" set "status"/);
    expect(statements()[4].parameters).toContain("Closed");
    expect(sql[5]).toMatch(/^insert into "inboxEvent"/);
  });

  it("gives back the clock and the cases the close took away", async () => {
    const before = {
      waitingSince: "2026-12-01T15:00:00.000Z",
      responseDueAt: "2026-12-01T19:00:00.000Z",
      closeProposedAt: null,
      closeProposedBy: null,
      closeProposedNote: null,
      cases: [
        { id: "k1", status: "Team", reviewAt: null },
        { id: "k2", status: "Waiting", reviewAt: "2026-12-05T15:00:00.000Z" }
      ]
    };
    const { db, statements } = recordingDatabase([
      [lockedConversation],
      [{ id: "m1" }],
      [{ id: "e1", type: "Closed", data: { viaMessageId: "m1", before } }],
      [closedRow],
      [{ id: "c1" }],
      [],
      [],
      []
    ]);
    const result = await undoReply(db, who);
    expect(result.data).toEqual({ id: "m1", reopened: true });
    const clock = statements().find((s) => s.sql.includes('"waitingSince" ='));
    expect(clock?.sql).toMatch(/^update "inboxConversation"/);
    expect(clock?.parameters).toEqual(
      expect.arrayContaining([
        before.waitingSince,
        before.responseDueAt,
        "c1",
        "co1",
        "Open"
      ])
    );
    const cases = statements().find((s) => /update "inboxCase"/i.test(s.sql));
    expect(cases?.sql).toContain(`'Closed'`);
    expect(cases?.parameters).toEqual(
      expect.arrayContaining(["k1", "Team", "k2", "Waiting", "c1", "co1"])
    );
  });

  it("does not reopen a ticket someone else changed after the send closed it", async () => {
    const { db, statements } = recordingDatabase([
      [lockedConversation],
      [{ id: "m1" }],
      [{ id: "e2", type: "Reopened", data: { from: "Closed", to: "Open" } }]
    ]);
    const result = await undoReply(db, who);
    expect(result).toEqual({
      data: { id: "m1", reopened: false },
      error: null
    });
    expect(
      statements().some((s) => s.sql.startsWith('update "inboxConversation"'))
    ).toBe(false);
  });

  it("does not reopen a ticket that was closed some other way", async () => {
    const { db, statements } = recordingDatabase([
      [lockedConversation],
      [{ id: "m1" }],
      [{ id: "e1", type: "Closed", data: { from: "Open", to: "Closed" } }]
    ]);
    const result = await undoReply(db, who);
    expect(result.data).toEqual({ id: "m1", reopened: false });
    expect(
      statements().some((s) => s.sql.startsWith('update "inboxConversation"'))
    ).toBe(false);
  });

  it("is refused when the send already left, and changes nothing else", async () => {
    const { db, statements } = recordingDatabase([
      [lockedConversation],
      [],
      [{ sentBy: "u1", deliveryStatus: "Sent" }]
    ]);
    const result = await undoReply(db, who);
    expect(result.error).toEqual({
      status: 409,
      message: "The reply was already sent"
    });
    expect(
      statements().some(
        (s) =>
          s.sql.startsWith('update "inboxConversation"') ||
          s.sql.startsWith('insert into "inboxEvent"')
      )
    ).toBe(false);
  });
});

describe("undoReply after «Send and propose closing»", () => {
  it("withdraws the proposal that same send made and gives its cases back", async () => {
    const before = {
      waitingSince: null,
      responseDueAt: null,
      closeProposedAt: null,
      closeProposedBy: null,
      closeProposedNote: null,
      cases: [{ id: "k1", status: "Waiting", reviewAt: null }]
    };
    const { db, statements } = recordingDatabase([
      [{ id: "c1" }],
      [{ id: "m1" }],
      [
        {
          id: "e1",
          type: "CloseProposed",
          data: { viaMessageId: "m1", before }
        }
      ],
      [
        {
          ...closedRow,
          status: "Open",
          closeProposedAt: "2026-12-01",
          closeProposedBy: "u1"
        }
      ],
      [{ id: "c1" }],
      [],
      [],
      []
    ]);
    const result = await undoReply(db, who);
    expect(result.error).toBeNull();
    const withdrawn = statements().find((s) =>
      s.sql.startsWith('update "inboxConversation" set "closeProposedAt"')
    );
    expect(withdrawn).toBeDefined();
    const cases = statements().find((s) => /update "inboxCase"/i.test(s.sql));
    expect(cases?.parameters).toEqual(
      expect.arrayContaining(["k1", "Waiting", "c1", "co1"])
    );
  });

  it("keeps a proposal somebody made after the reply", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "c1" }],
      [{ id: "m1" }],
      [{ id: "e2", type: "CloseProposed", data: {} }]
    ]);
    await undoReply(db, who);
    expect(
      statements().some((s) => s.sql.startsWith('update "inboxConversation"'))
    ).toBe(false);
  });

  it("restores a pre-existing Ready case together with its closeNote", async () => {
    const before = {
      waitingSince: null,
      responseDueAt: null,
      closeProposedAt: null,
      closeProposedBy: null,
      closeProposedNote: null,
      cases: [
        {
          id: "k1",
          status: "Ready",
          reviewAt: null,
          closeNote: "Existing ready note"
        }
      ]
    };
    const { db, statements } = recordingDatabase([
      [{ id: "c1" }],
      [{ id: "m1" }],
      [
        {
          id: "e1",
          type: "CloseProposed",
          data: { viaMessageId: "m1", before }
        }
      ],
      [
        {
          ...closedRow,
          status: "Open",
          closeProposedAt: "2026-12-01",
          closeProposedBy: "u1"
        }
      ],
      [{ id: "c1" }],
      [],
      [],
      []
    ]);
    const result = await undoReply(db, who);
    expect(result.error).toBeNull();
    const cases = statements().find((s) => /update "inboxCase"/i.test(s.sql));
    expect(cases?.sql).toContain('"closeNote" = v."closeNote"');
    expect(cases?.parameters).toEqual(
      expect.arrayContaining([
        "k1",
        "Ready",
        null,
        "Existing ready note",
        "c1",
        "co1"
      ])
    );
  });
});

describe("sendReply hardening", () => {
  const actor = { userId: "u1", direction: "None" as const };
  const settings = { onlyAuthorizerCloses: true };
  const baseInput = {
    conversationId: "c1",
    mode: "reply" as const,
    variant: "send" as const,
    to: [],
    cc: [],
    bcc: [],
    body: "",
    attachmentIds: [],
    files: [],
    stagedFiles: []
  };

  it("persists WhatsApp template and saves closeNote of Ready cases before proposing close", async () => {
    const { db, statements } = recordingDatabase([
      [
        {
          id: "c1",
          channel: "WhatsApp",
          assignee: "u1",
          subject: null,
          contactPhone: "+52155",
          contactExternalId: null,
          lastInboundAt: null
        }
      ],
      [{ id: "im1" }],
      [{ status: "Open" }],
      [{ sendAt: "2026-12-03T01:00:08.000Z" }],
      [
        {
          waitingSince: null,
          responseDueAt: null,
          closeProposedAt: null,
          closeProposedBy: null,
          closeProposedNote: null
        }
      ],
      [{ id: "k1", status: "Ready", reviewAt: null, closeNote: "Ready note" }],
      [
        {
          ...closedRow,
          channel: "WhatsApp",
          status: "Open",
          assignee: "u1"
        }
      ],
      [{ id: "c1" }],
      []
    ]);
    const template = { name: "reopen", language: "es_MX" };
    const result = await sendReply(
      db,
      { storage: { from: () => ({}) } } as never,
      {
        companyId: "co1",
        userId: "u1",
        actor,
        settings,
        input: {
          ...baseInput,
          variant: "proposeClose",
          proposeNote: "Se resolvió",
          template
        }
      }
    );
    expect(result.error).toBeNull();
    const messageInsert = statements().find((s) =>
      s.sql.startsWith('insert into "inboxMessage"')
    );
    expect(messageInsert?.sql).toContain('"template"');
    expect(messageInsert?.parameters).toContain(JSON.stringify(template));
    const eventInsert = statements().find((s) =>
      s.sql.startsWith('insert into "inboxEvent"')
    );
    expect(JSON.stringify(eventInsert?.parameters)).toContain("Ready note");
  });

  it("refuses an oversized staged blob before calling arrayBuffer()", async () => {
    const { db, statements } = recordingDatabase([]);
    let arrayBufferCalled = false;
    const storage = {
      storage: {
        from: () => ({
          download: async () => ({
            error: null,
            data: {
              size: MAX_REPLY_ATTACHMENT_BYTES + 1,
              arrayBuffer: async () => {
                arrayBufferCalled = true;
                return new ArrayBuffer(0);
              }
            }
          }),
          remove: async () => ({ error: null })
        })
      }
    };
    const result = await sendReply(db, storage as never, {
      companyId: "co1",
      userId: "u1",
      actor,
      settings,
      input: {
        ...baseInput,
        body: "Hola",
        stagedFiles: [
          {
            path: "co1/inbox/up1/big.bin",
            name: "big.bin",
            contentType: "application/octet-stream"
          }
        ]
      }
    });
    expect(result.error).toEqual({
      status: 422,
      message: "The attachments are over 20 MB",
      field: "files"
    });
    expect(arrayBufferCalled).toBe(false);
    expect(statements()).toHaveLength(0);
  });

  it("refuses a second staged blob that pushes total over 20 MB before arrayBuffer()", async () => {
    const { db } = recordingDatabase([]);
    let secondBuffered = false;
    let call = 0;
    const storage = {
      storage: {
        from: () => ({
          download: async () => {
            call += 1;
            if (call === 1) {
              return {
                error: null,
                data: {
                  size: MAX_REPLY_ATTACHMENT_BYTES,
                  arrayBuffer: async () =>
                    new ArrayBuffer(MAX_REPLY_ATTACHMENT_BYTES)
                }
              };
            }
            return {
              error: null,
              data: {
                size: 1,
                arrayBuffer: async () => {
                  secondBuffered = true;
                  return new ArrayBuffer(1);
                }
              }
            };
          },
          remove: async () => ({ error: null })
        })
      }
    };
    const result = await sendReply(db, storage as never, {
      companyId: "co1",
      userId: "u1",
      actor,
      settings,
      input: {
        ...baseInput,
        body: "Hola",
        stagedFiles: [
          {
            path: "co1/inbox/up1/a.bin",
            name: "a.bin",
            contentType: "application/octet-stream"
          },
          {
            path: "co1/inbox/up2/b.bin",
            name: "b.bin",
            contentType: "application/octet-stream"
          }
        ]
      }
    });
    expect(result.error?.status).toBe(422);
    expect(secondBuffered).toBe(false);
  });
});

describe("deleteNote", () => {
  const note = {
    companyId: "co1",
    userId: "u1",
    conversationId: "c1",
    noteId: "n1"
  };
  function bucket() {
    const removed: string[][] = [];
    const buckets: string[] = [];
    const client = {
      storage: {
        from: (name: string) => {
          buckets.push(name);
          return {
            remove: async (paths: string[]) => {
              removed.push(paths);
              return { error: null };
            }
          };
        }
      }
    };
    return { removed, buckets, client: client as never };
  }

  it("removes the note's files from the company bucket", async () => {
    const { removed, buckets, client } = bucket();
    const { db, statements } = recordingDatabase([
      [{ storagePath: "co1/inbox/c1/n1/a.pdf" }, { storagePath: null }],
      [{ id: "n1" }]
    ]);
    const result = await deleteNote(db, client, note);
    expect(result.error).toBeNull();
    expect(buckets).toEqual(["co1"]);
    expect(removed).toEqual([["co1/inbox/c1/n1/a.pdf"]]);
    expect(statements()[0].parameters).toEqual(
      expect.arrayContaining(["n1", "co1"])
    );
  });

  it("removes no file when the caller is not the author", async () => {
    const { removed, client } = bucket();
    const { db } = recordingDatabase([
      [{ storagePath: "co1/inbox/c1/n1/a.pdf" }],
      [],
      [{ id: "n1" }]
    ]);
    const result = await deleteNote(db, client, note);
    expect(result.error?.status).toBe(403);
    expect(removed).toEqual([]);
  });
});
