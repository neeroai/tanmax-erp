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
import {
  addNote,
  approvedTemplates,
  listWhatsappTemplates,
  searchLinkDocuments,
  setCaseFields
} from "./inbox.service";
import {
  MAX_REPLY_ATTACHMENT_BYTES,
  parseEmailDoc,
  renderEmailHtml
} from "./inbox.utils";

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

type Upload = { path: string; bytes: number };

/** A storage client that records uploads and removals, and can be told to fail on the nth upload. */
function fakeStorage(failOn?: number) {
  const uploads: Upload[] = [];
  const removed: string[][] = [];
  let count = 0;
  const client = {
    storage: {
      from: () => ({
        upload: async (path: string, data: Uint8Array) => {
          count += 1;
          if (count === failOn) return { error: new Error("down") };
          uploads.push({ path, bytes: data.byteLength });
          return { error: null };
        },
        remove: async (paths: string[]) => {
          removed.push(paths);
          return { error: null };
        }
      })
    }
  };
  return { client: client as never, uploads, removed };
}

const bytes = (n: number) => new Uint8Array(n);

describe("addNote with files", () => {
  const who = {
    companyId: "co1",
    userId: "u1",
    conversationId: "c1",
    body: "see attached"
  };

  it("stores each file under the company, conversation and note, and attaches it to the note", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "c1" }],
      [{ id: "n1" }],
      [],
      []
    ]);
    const storage = fakeStorage();
    const result = await addNote(db, storage.client, {
      ...who,
      files: [
        { name: "a b.pdf", contentType: "application/pdf", data: bytes(10) }
      ]
    });
    expect(result).toEqual({ data: { id: "n1" }, error: null });
    expect(storage.uploads).toEqual([
      { path: "co1/inbox/c1/n1/a_b.pdf", bytes: 10 }
    ]);
    const [exists, , note, attachment] = statements();
    expect(exists.parameters).toContain("co1");
    expect(note.sql).toMatch(/^insert into "inboxNote"/);
    expect(attachment.sql).toMatch(/^insert into "inboxAttachment"/);
    expect(attachment.sql).toContain('"noteId"');
    expect(attachment.sql).not.toContain('"messageId"');
    expect(attachment.parameters).toEqual(
      expect.arrayContaining(["co1", "n1", "co1/inbox/c1/n1/a_b.pdf"])
    );
  });

  it("refuses files over 20 MB together without touching storage or the database", async () => {
    const { db, statements } = recordingDatabase([]);
    const storage = fakeStorage();
    const result = await addNote(db, storage.client, {
      ...who,
      files: [
        {
          name: "a",
          contentType: null,
          data: bytes(MAX_REPLY_ATTACHMENT_BYTES)
        },
        { name: "b", contentType: null, data: bytes(1) }
      ]
    });
    expect(result.error?.status).toBe(422);
    expect(storage.uploads).toHaveLength(0);
    expect(statements()).toHaveLength(0);
  });

  it("refuses a note with neither text nor files", async () => {
    const { db } = recordingDatabase([]);
    const result = await addNote(db, fakeStorage().client, {
      ...who,
      body: "  "
    });
    expect(result.error?.message).toBe("Write the note");
  });

  it("refuses a conversation of another company before storing anything", async () => {
    const { db } = recordingDatabase([[]]);
    const storage = fakeStorage();
    const result = await addNote(db, storage.client, {
      ...who,
      files: [{ name: "a", contentType: null, data: bytes(1) }]
    });
    expect(result.error?.status).toBe(404);
    expect(storage.uploads).toHaveLength(0);
  });

  it("removes the files already stored when a later upload fails", async () => {
    const { db } = recordingDatabase([[{ id: "c1" }], [{ id: "n1" }]]);
    const storage = fakeStorage(2);
    const result = await addNote(db, storage.client, {
      ...who,
      files: [
        { name: "a", contentType: null, data: bytes(1) },
        { name: "b", contentType: null, data: bytes(1) }
      ]
    });
    expect(result.error?.status).toBe(502);
    expect(storage.removed).toEqual([["co1/inbox/c1/n1/a"]]);
  });
});

describe("searchLinkDocuments", () => {
  it("looks up the readable id inside the caller's company only", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "q1", readableId: "QUO-1", customerId: "cu1" }]
    ]);
    const result = await searchLinkDocuments(db, {
      companyId: "co1",
      documentType: "quote",
      term: "QUO-1"
    });
    expect(result.data).toEqual([
      { id: "q1", readableId: "QUO-1", customerId: "cu1" }
    ]);
    const [query] = statements();
    expect(query.sql).toContain('from "quote"');
    expect(query.sql).toContain('"companyId" = $1');
    expect(query.sql).toContain('"quoteId" ilike');
    expect(query.parameters).toContain("co1");
    expect(query.parameters).toContain("%QUO-1%");
  });

  it("searches sales orders in their own table, with the wildcards of the text escaped", async () => {
    const { db, statements } = recordingDatabase([[]]);
    await searchLinkDocuments(db, {
      companyId: "co1",
      documentType: "salesOrder",
      term: "50%_"
    });
    const [query] = statements();
    expect(query.sql).toContain('from "salesOrder"');
    expect(query.parameters).toContain("%50\\%\\_%");
  });

  it("does not search for less than two characters", async () => {
    const { db, statements } = recordingDatabase([]);
    const result = await searchLinkDocuments(db, {
      companyId: "co1",
      documentType: "quote",
      term: " a "
    });
    expect(result.data).toEqual([]);
    expect(statements()).toHaveLength(0);
  });
});

describe("setCaseFields links", () => {
  const who = {
    companyId: "co1",
    userId: "u1",
    conversationId: "c1",
    caseId: "k1"
  };

  it("refuses a quote that is not in this company", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "k1", status: "Team", caseTypeId: null, title: "t" }],
      []
    ]);
    const result = await setCaseFields(db, { ...who, quoteId: "foreign" });
    expect(result.error).toEqual({
      status: 422,
      message: "Quote not found",
      field: "quoteId"
    });
    const lookup = statements()[1];
    expect(lookup.sql).toContain('from "quote"');
    expect(lookup.parameters).toContain("co1");
    expect(statements().some((s) => s.sql.startsWith("update"))).toBe(false);
  });

  it("does not change the links of a closed case", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "k1", status: "Closed", caseTypeId: null, title: "t" }]
    ]);
    const result = await setCaseFields(db, { ...who, quoteId: null });
    expect(result.error?.status).toBe(409);
    expect(statements().some((s) => s.sql.startsWith("update"))).toBe(false);
  });

  it("clears a link on an open case with one company-scoped UPDATE", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "k1", status: "Team", caseTypeId: null, title: "t" }],
      [{ id: "k1" }]
    ]);
    const result = await setCaseFields(db, { ...who, salesOrderId: null });
    expect(result.error).toBeNull();
    const update = statements()[1];
    expect(update.sql).toMatch(/^update "inboxCase" set/);
    expect(update.sql).toContain('"salesOrderId" = $');
    expect(update.parameters).toContain("co1");
  });
});

describe("renderEmailHtml", () => {
  const doc = (content: unknown[]) => ({ type: "doc", content });
  const p = (...content: unknown[]) => ({ type: "paragraph", content });

  it("escapes text so markup typed by a person stays text", () => {
    expect(
      renderEmailHtml(
        doc([p({ type: "text", text: '<script>alert("x")</script> & co' })])
      )
    ).toBe("<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co</p>");
  });

  it("keeps bold and a safe link, and drops a javascript link but not its text", () => {
    const html = renderEmailHtml(
      doc([
        p(
          {
            type: "text",
            text: "ok",
            marks: [
              { type: "bold" },
              { type: "link", attrs: { href: "https://x.test/a?b=1&c=2" } }
            ]
          },
          {
            type: "text",
            text: "bad",
            marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }]
          }
        )
      ])
    );
    expect(html).toBe(
      '<p><a href="https://x.test/a?b=1&amp;c=2" rel="noopener noreferrer"><strong>ok</strong></a>bad</p>'
    );
  });

  it("never emits a tag, attribute or handler the allowlist does not have", () => {
    const html = renderEmailHtml(
      doc([
        {
          type: "iframe",
          attrs: { src: "https://evil.test" },
          content: [p({ type: "text", text: "inside" })]
        },
        {
          type: "paragraph",
          attrs: { onclick: "steal()" },
          content: [{ type: "image", attrs: { src: "x", onerror: "steal()" } }]
        }
      ])
    );
    expect(html).toBe("<p>inside</p><p></p>");
    expect(html).not.toMatch(/iframe|onclick|onerror|<img/i);
  });

  it("stops at a depth no editor produces", () => {
    let node: unknown = { type: "text", text: "deep" };
    for (let i = 0; i < 50; i++) node = { type: "blockquote", content: [node] };
    expect(renderEmailHtml(node)).not.toContain("deep");
  });

  it("reads a posted document only when it is a JSON object", () => {
    expect(parseEmailDoc('{"type":"doc"}')).toEqual({ type: "doc" });
    expect(parseEmailDoc("[1]")).toBeNull();
    expect(parseEmailDoc("not json")).toBeNull();
    expect(parseEmailDoc(undefined)).toBeNull();
  });
});

describe("WhatsApp templates", () => {
  const payload = {
    data: {
      templates: [
        {
          name: "reopen",
          language: "es_MX",
          status: "APPROVED",
          components: [{ type: "BODY", text: "Hola, seguimos?" }]
        },
        {
          name: "with_vars",
          language: "es_MX",
          status: "APPROVED",
          components: [
            { type: "BODY", text: "Hola {{1}}, tu pedido {{2}} y {{1}}" }
          ]
        },
        { name: "pending_one", language: "es_MX", status: "PENDING" },
        { language: "es_MX", status: "APPROVED" }
      ]
    }
  };

  it("keeps only approved templates and counts their distinct variables", () => {
    expect(approvedTemplates(payload)).toEqual([
      {
        name: "reopen",
        language: "es_MX",
        body: "Hola, seguimos?",
        variables: 0
      },
      {
        name: "with_vars",
        language: "es_MX",
        body: "Hola {{1}}, tu pedido {{2}} y {{1}}",
        variables: 2
      }
    ]);
    expect(approvedTemplates(null)).toEqual([]);
    expect(approvedTemplates({ data: { templates: "x" } })).toEqual([]);
  });

  it("asks the gateway for the number of THIS company's conversation, with the key header", async () => {
    const { db, statements } = recordingDatabase([
      [{ channel: "WhatsApp", account: "1234 5" }]
    ]);
    const calls: Array<{ url: string; headers: unknown }> = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, headers: init?.headers });
      return new Response(JSON.stringify(payload), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await listWhatsappTemplates(
      db,
      { companyId: "co1", conversationId: "c1" },
      { base: "https://gateway.test", key: "k" },
      fetcher
    );
    expect(result.data).toHaveLength(2);
    expect(statements()[0].parameters).toContain("co1");
    expect(calls).toEqual([
      {
        url: "https://gateway.test/api/templates?phoneNumberId=1234%205",
        headers: { "x-neero-api-key": "k" }
      }
    ]);
  });

  it("refuses an email conversation, a missing gateway and a failing gateway", async () => {
    const never = (async () => {
      throw new Error("must not be called");
    }) as unknown as typeof fetch;
    const gateway = { base: "https://gateway.test", key: "k" };
    const ids = { companyId: "co1", conversationId: "c1" };
    const email = recordingDatabase([
      [{ channel: "Email", account: "a@x.test" }]
    ]);
    expect(
      (await listWhatsappTemplates(email.db, ids, gateway, never)).error?.status
    ).toBe(422);
    const none = recordingDatabase([[{ channel: "WhatsApp", account: "1" }]]);
    expect(
      (await listWhatsappTemplates(none.db, ids, null, never)).error?.status
    ).toBe(503);
    const down = recordingDatabase([[{ channel: "WhatsApp", account: "1" }]]);
    const failing = (async () =>
      new Response("{}", { status: 500 })) as unknown as typeof fetch;
    expect(
      (await listWhatsappTemplates(down.db, ids, gateway, failing)).error
        ?.status
    ).toBe(502);
  });
});
