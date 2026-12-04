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
  agentOptionForm,
  internalTicketForm,
  saveAgentOptionValidator
} from "./inbox.models";
import { deleteAgentOption, saveAgentOption } from "./inbox.service";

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

const who = { companyId: "co1", userId: "u1" };
const values = {
  accountId: "a1",
  title: "Cotizar",
  description: "",
  answer: "",
  url: null,
  instructions: "Pide medidas.",
  isQuickReply: true,
  sortOrder: 1,
  active: true
};

describe("saveAgentOption", () => {
  it("refuses an account that is not a chat account of the company", async () => {
    const { db, statements } = recordingDatabase([[]]);
    const result = await saveAgentOption(db, { ...who, values });
    expect(result.error).toMatchObject({ status: 422 });
    expect(statements()).toHaveLength(1);
    expect(statements()[0]?.parameters).toEqual([
      "a1",
      "co1",
      "WhatsApp",
      "Instagram",
      "Messenger"
    ]);
  });

  it("edits only inside the company and the account", async () => {
    const { db, statements } = recordingDatabase([[{ id: "a1" }], []]);
    const result = await saveAgentOption(db, {
      ...who,
      values: { ...values, id: "o1" }
    });
    expect(result.error).toMatchObject({ status: 404 });
    const update = statements()[1];
    expect(update?.sql).toMatch(
      /"id" = .* and "companyId" = .* and "accountId" = /
    );
    expect(update?.parameters.slice(-3)).toEqual(["o1", "co1", "a1"]);
  });

  it("deletes only inside the company", async () => {
    const { db, statements } = recordingDatabase([[]]);
    const result = await deleteAgentOption(db, { ...who, id: "o1" });
    expect(result.error).toMatchObject({ status: 404 });
    expect(statements()[0]?.parameters).toEqual(["o1", "co1"]);
  });
});

describe("agent option input", () => {
  const parse = (o: object) =>
    saveAgentOptionValidator.safeParse({ ...values, ...o }).success;
  it.each([
    ["a title of 20", { title: "x".repeat(20) }, true],
    ["a title of 21", { title: "x".repeat(21) }, false],
    ["a description of 73", { description: "x".repeat(73) }, false],
    ["an https link", { url: "https://x.example" }, true],
    ["an http link", { url: "http://x.example" }, false],
    ["a script link", { url: "javascript:alert(1)" }, false],
    ["a negative order", { sortOrder: -1 }, false]
  ])("%s", (_name, o, valid) => {
    expect(parse(o)).toBe(valid);
  });

  it("an option that says nothing is refused", () => {
    expect(parse({ answer: "", url: null, instructions: "" })).toBe(false);
  });

  it("the form reads an empty link as none", () => {
    const form = new FormData();
    form.set("intent", "option");
    form.set("accountId", "a1");
    form.set("title", "Cotizar");
    form.set("url", "");
    form.set("instructions", "Pide medidas.");
    expect(agentOptionForm.parse(Object.fromEntries(form))).toMatchObject({
      url: undefined,
      sortOrder: 0,
      active: false
    });
  });
});

describe("required fields of the inbox forms", () => {
  const messages = (result: {
    success: boolean;
    error?: { issues: { message: string }[] };
  }) => result.error?.issues.map((i) => i.message).join(" ") ?? "";

  it("says what is missing instead of the validator's own words", () => {
    const ticket = messages(internalTicketForm.safeParse(new FormData()));
    const option = messages(agentOptionForm.safeParse(new FormData()));
    expect(ticket).toContain("Choose a person");
    expect(ticket).toContain("Say what is needed");
    expect(option).toContain("Title is required");
    expect(`${ticket} ${option}`).not.toMatch(/received undefined/);
  });
});
