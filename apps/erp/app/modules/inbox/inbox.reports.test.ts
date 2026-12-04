// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { KyselyDatabase } from "@carbon/database/client";
import { parseAbsolute } from "@internationalized/date";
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
import { listHistory, saveAssignmentRules } from "./inbox.service";
import {
  type AccuracyCase,
  type BusinessRules,
  businessMillis,
  calculateAccuracy,
  calculateResponseTimes,
  countSurvey,
  historySearch,
  historyStateOf,
  parseHistoryFilters,
  type TimingConversation,
  type TimingMessage
} from "./inbox.utils";

const ms = (iso: string) => parseAbsolute(iso, "UTC").toDate().getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Every hour of every day, in UTC: elapsed time equals business time. */
const ALWAYS: BusinessRules = {
  start: "00:00",
  end: "24:00",
  days: [1, 2, 3, 4, 5, 6, 7],
  holidays: new Set(),
  timeZone: "UTC"
};

/** The default week: 09:00 to 18:00, Monday to Friday, in Mexico City (UTC-6 in November 2026). */
const OFFICE: BusinessRules = {
  start: "09:00",
  end: "18:00",
  days: [1, 2, 3, 4, 5],
  holidays: new Set(),
  timeZone: "America/Mexico_City"
};

describe("history state", () => {
  it("a merged case wins over the discard the merge also writes", () => {
    expect(historyStateOf("Discarded", "ik_dest")).toBe("Merged");
    expect(historyStateOf("Discarded", null)).toBe("Discarded");
    expect(historyStateOf("Closed", null)).toBe("Closed");
  });

  it("an open case is not in the history", () => {
    for (const status of ["Team", "Waiting", "Ready"] as const) {
      expect(historyStateOf(status, null)).toBeNull();
    }
  });
});

describe("history filters in the URL", () => {
  it("drops what is not a valid filter", () => {
    const filters = parseHistoryFilters(
      new URLSearchParams({
        state: "Open",
        owner: "not an id",
        caseType: "DROP TABLE",
        from: "4/11/2026",
        to: "2026-13-45",
        q: "  Casa  ",
        page: "-3"
      })
    );
    expect(filters).toEqual({
      q: "Casa",
      state: "",
      caseTypeId: "",
      owner: "",
      from: "",
      to: "",
      page: 0
    });
  });

  it("keeps a valid state, ids, days and page", () => {
    expect(
      parseHistoryFilters(
        new URLSearchParams(
          "state=Merged&owner=u_1&caseType=ict_9&from=2026-11-04&to=2026-11-04&page=2"
        )
      )
    ).toMatchObject({
      state: "Merged",
      owner: "u_1",
      caseTypeId: "ict_9",
      from: "2026-11-04",
      to: "2026-11-04",
      page: 2
    });
  });

  it("a link keeps the other filters and goes back to the first page", () => {
    const filters = parseHistoryFilters(
      new URLSearchParams({ q: "Casa Moreno", owner: "u_2", page: "3" })
    );
    expect(historySearch(filters, { state: "Merged" })).toBe(
      "?q=Casa+Moreno&state=Merged&owner=u_2"
    );
    expect(historySearch(filters, { page: 4 })).toBe(
      "?q=Casa+Moreno&owner=u_2&page=4"
    );
    expect(historySearch(parseHistoryFilters(new URLSearchParams()))).toBe("");
  });
});

describe("businessMillis", () => {
  it("counts only the office hours between Friday evening and Monday morning", () => {
    // Fri 17:00 local = 23:00Z; Mon 10:00 local = 16:00Z.
    expect(
      businessMillis(
        ms("2026-11-06T23:00:00Z"),
        ms("2026-11-09T16:00:00Z"),
        OFFICE
      )
    ).toBe(2 * HOUR);
  });

  it("skips a holiday", () => {
    const rules = { ...OFFICE, holidays: new Set(["2026-11-09"]) };
    // Fri 17:00 local to Tue 10:00 local: one hour each side of a skipped Monday.
    expect(
      businessMillis(
        ms("2026-11-06T23:00:00Z"),
        ms("2026-11-10T16:00:00Z"),
        rules
      )
    ).toBe(2 * HOUR);
  });

  it("is zero over a weekend and when the end is not after the start", () => {
    expect(
      businessMillis(
        ms("2026-11-07T16:00:00Z"),
        ms("2026-11-08T18:00:00Z"),
        OFFICE
      )
    ).toBe(0);
    expect(
      businessMillis(
        ms("2026-11-05T16:00:00Z"),
        ms("2026-11-05T16:00:00Z"),
        OFFICE
      )
    ).toBe(0);
    expect(
      businessMillis(
        ms("2026-11-05T17:00:00Z"),
        ms("2026-11-05T16:00:00Z"),
        OFFICE
      )
    ).toBe(0);
  });

  it("treats a 24:00 end as the end of the day", () => {
    expect(
      businessMillis(
        ms("2026-11-01T01:00:00Z"),
        ms("2026-11-01T03:00:00Z"),
        ALWAYS
      )
    ).toBe(2 * HOUR);
    expect(
      businessMillis(
        ms("2026-11-01T23:00:00Z"),
        ms("2026-11-02T01:00:00Z"),
        ALWAYS
      )
    ).toBe(2 * HOUR);
  });
});

describe("calculateResponseTimes", () => {
  const conversations: TimingConversation[] = [
    {
      id: "a",
      channel: "WhatsApp",
      assignee: "u",
      createdMs: ms("2026-11-01T00:00:00Z"),
      closedMs: ms("2026-11-02T00:00:00Z")
    },
    {
      id: "b",
      channel: "WhatsApp",
      assignee: "u",
      createdMs: ms("2026-11-01T00:00:00Z"),
      closedMs: ms("2026-11-04T00:00:00Z")
    }
  ];
  const message = (
    conversationId: string,
    direction: "Inbound" | "Outbound",
    at: string,
    deliveryStatus: string | null = null,
    sentBy: string | null = "person",
    byAgent = false
  ): TimingMessage => ({
    conversationId,
    direction,
    atMs: ms(at),
    sentBy,
    byAgent,
    deliveryStatus
  });
  const now = ms("2026-11-05T01:00:00Z");

  it("takes medians and counts the WhatsApp conversations left unanswered", () => {
    const messages = [
      message("a", "Inbound", "2026-11-01T01:00:00Z"),
      message("a", "Outbound", "2026-11-01T03:00:00Z", "Sent"),
      message("b", "Inbound", "2026-11-01T01:00:00Z"),
      message("b", "Outbound", "2026-11-01T05:00:00Z", "Sent"),
      message("b", "Inbound", "2026-11-02T01:00:00Z"),
      message("b", "Outbound", "2026-11-02T02:00:00Z", "Failed")
    ];
    expect(
      calculateResponseTimes(conversations, messages, now, ALWAYS)
    ).toEqual({
      conversations: 2,
      firstResponseMs: 3 * HOUR,
      closeMs: 2 * DAY,
      outsideWindow: 1
    });
  });

  it("is null without data, and zero when a WhatsApp conversation is evaluable but nothing is overdue", () => {
    expect(calculateResponseTimes([], [], now, ALWAYS)).toEqual({
      conversations: 0,
      firstResponseMs: null,
      closeMs: null,
      outsideWindow: null
    });
    const first = conversations
      .slice(0, 1)
      .map((c) => ({ ...c, closedMs: null }));
    const result = calculateResponseTimes(
      first,
      [message("a", "Inbound", "2026-11-05T00:00:00Z")],
      now,
      ALWAYS
    );
    expect(result.outsideWindow).toBe(0);
    expect(result.firstResponseMs).toBeNull();
    expect(result.closeMs).toBeNull();
  });

  it("an automatic reply of the agent is not the first response", () => {
    const messages = [
      message("a", "Inbound", "2026-11-01T01:00:00Z"),
      message("a", "Outbound", "2026-11-01T01:00:05Z", "Sent", null, true),
      message("a", "Outbound", "2026-11-01T02:00:00Z", "Sent", "person")
    ];
    expect(
      calculateResponseTimes(conversations.slice(0, 1), messages, now, ALWAYS)
        .firstResponseMs
    ).toBe(HOUR);
  });

  it("a reply that is still scheduled or was cancelled is not a response", () => {
    const messages = [
      message("a", "Inbound", "2026-11-01T01:00:00Z"),
      message("a", "Outbound", "2026-11-01T01:30:00Z", "Scheduled"),
      message("a", "Outbound", "2026-11-01T01:40:00Z", "Cancelled")
    ];
    expect(
      calculateResponseTimes(conversations.slice(0, 1), messages, now, ALWAYS)
        .firstResponseMs
    ).toBeNull();
  });

  it("the agent's reply keeps the WhatsApp window answered", () => {
    const messages = [
      message("a", "Inbound", "2026-11-01T01:00:00Z"),
      message("a", "Outbound", "2026-11-01T01:00:05Z", "Sent", null, true)
    ];
    expect(
      calculateResponseTimes(
        conversations.slice(0, 1),
        messages,
        ms("2026-11-03T00:00:00Z"),
        ALWAYS
      ).outsideWindow
    ).toBe(0);
  });

  it("measures the first response in business hours", () => {
    const messages = [
      message("a", "Inbound", "2026-11-06T23:00:00Z"),
      message("a", "Outbound", "2026-11-09T16:00:00Z", "Sent")
    ];
    expect(
      calculateResponseTimes(
        conversations.slice(0, 1),
        messages,
        ms("2026-11-10T00:00:00Z"),
        OFFICE
      ).firstResponseMs
    ).toBe(2 * HOUR);
  });

  it("ignores what happens after the moment of the report", () => {
    const messages = [
      message("a", "Inbound", "2026-11-01T01:00:00Z"),
      message("a", "Outbound", "2026-11-06T03:00:00Z", "Sent")
    ];
    expect(
      calculateResponseTimes(conversations.slice(0, 1), messages, now, ALWAYS)
        .firstResponseMs
    ).toBeNull();
  });
});

describe("calculateAccuracy", () => {
  const kase = (over: Partial<AccuracyCase>): AccuracyCase => ({
    caseTypeId: "A",
    typeBeforePerson: undefined,
    confirmedBy: null,
    discarded: false,
    ...over
  });

  it("groups by the type the AI chose and tells confirmed, changed, typed by a person and pending", () => {
    const result = calculateAccuracy([
      kase({}),
      kase({ typeBeforePerson: "A", confirmedBy: "u" }),
      kase({ caseTypeId: "B", typeBeforePerson: "A", confirmedBy: "u" }),
      kase({ caseTypeId: "B", typeBeforePerson: null, confirmedBy: "u" }),
      kase({ discarded: true })
    ]);
    expect(result.total).toBe(5);
    expect(result.rows).toEqual([
      {
        caseTypeId: "A",
        cases: 4,
        confirmed: 1,
        corrected: 1,
        typedByPerson: 0,
        pending: 2,
        discarded: 1,
        rate: 0.5
      },
      {
        caseTypeId: null,
        cases: 1,
        confirmed: 0,
        corrected: 0,
        typedByPerson: 1,
        pending: 0,
        discarded: 0,
        rate: null
      }
    ]);
  });

  it("a type a person picked and the AI never set is still the AI's when nobody changed it", () => {
    const result = calculateAccuracy([kase({ confirmedBy: "u" })]);
    expect(result.rows[0]).toMatchObject({
      caseTypeId: "A",
      confirmed: 1,
      rate: 1
    });
  });

  it("returns null when there are no cases", () => {
    expect(calculateAccuracy([])).toEqual({ rows: [], total: null });
  });
});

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

describe("listHistory", () => {
  const filters = {
    q: "",
    state: "" as const,
    caseTypeId: "",
    owner: "",
    from: "",
    to: "",
    page: 0
  };

  it("reads only the company's ended cases, with the filters as parameters", async () => {
    const { db, statements } = recordingDatabase([
      [{ timezone: "America/Mexico_City" }],
      [{ total: 1 }],
      [
        {
          caseId: "ik1",
          conversationId: "ic1",
          status: "Discarded",
          title: "Quote",
          caseTypeId: "ict1",
          discardReason: null,
          mergedIntoId: "ik2",
          closedBy: null,
          destinationTitle: "Order",
          destinationConversationId: "ic2",
          ticketNumber: 12,
          assignee: "u1",
          contactName: "Ana",
          contactEmail: null,
          contactPhone: null,
          customerName: null,
          endingBy: "u2",
          endedAt: "2026-11-04T16:00:00.000Z"
        }
      ]
    ]);
    const result = await listHistory(db, "co1", {
      ...filters,
      state: "Merged",
      owner: "u1",
      caseTypeId: "ict1",
      from: "2026-11-04",
      to: "2026-11-04",
      q: "ana"
    });
    expect(result.data?.count).toBe(1);
    expect(result.data?.rows[0]).toMatchObject({
      state: "Merged",
      destinationConversationId: "ic2",
      endedBy: "u2",
      owner: "u1"
    });
    const [, count, page] = statements();
    for (const statement of [count, page]) {
      expect(statement.sql).toContain('"inboxCase"."companyId" = $');
      expect(statement.sql).toContain(
        '"inboxEvent"."companyId" = "inboxCase"."companyId"'
      );
      expect(statement.sql).toContain("left join lateral");
      expect(statement.parameters).toEqual(
        expect.arrayContaining([
          "co1",
          "Closed",
          "Discarded",
          "ict1",
          "u1",
          "2026-11-04",
          "America/Mexico_City",
          "%ana%"
        ])
      );
    }
    expect(page.sql).toContain("limit $");
  });

  it("finds a name with or without its accents", async () => {
    const { db, statements } = recordingDatabase([
      [{ timezone: "UTC" }],
      [{ total: 0 }],
      []
    ]);
    await listHistory(db, "co1", { ...filters, q: "MÉNDEZ Muñoz" });
    const [, count] = statements();
    expect(count.parameters).toContain("%mendez munoz%");
    expect(count.sql).toContain(
      `translate(lower("inboxConversation"."contactName")`
    );
    expect(count.sql).not.toContain("ilike");
  });

  it("an open case never comes back, even if a row of one slips through", async () => {
    const { db } = recordingDatabase([
      [{ timezone: "UTC" }],
      [{ total: 1 }],
      [{ caseId: "ik1", status: "Team", mergedIntoId: null, endedAt: null }]
    ]);
    const result = await listHistory(db, "co1", filters);
    expect(result.data?.rows).toEqual([]);
  });
});

describe("saveAssignmentRules", () => {
  const who = {
    companyId: "co1",
    userId: "u9",
    changes: [
      { caseTypeId: "ict1", assignee: "u1" },
      { caseTypeId: "ict2", assignee: null }
    ]
  };

  it("refuses a case type of another company without writing", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "ict1" }],
      [{ id: "u1" }]
    ]);
    const result = await saveAssignmentRules(db, who);
    expect(result.error?.status).toBe(404);
    expect(statements().some((s) => /^\s*update/i.test(s.sql))).toBe(false);
    expect(statements()[0].parameters).toContain("co1");
  });

  it("refuses an owner who is not an active employee of the company", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "ict1" }, { id: "ict2" }],
      []
    ]);
    const result = await saveAssignmentRules(db, who);
    expect(result.error).toMatchObject({ status: 422, field: "assignee" });
    expect(statements().some((s) => /^\s*update/i.test(s.sql))).toBe(false);
    expect(statements()[1].sql).toContain('"active" = $');
  });

  it("writes every row in one statement scoped to the company and counts the rows returned", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "ict1" }, { id: "ict2" }],
      [{ id: "u1" }],
      [{ id: "ict1" }]
    ]);
    const result = await saveAssignmentRules(db, who);
    expect(result.data).toEqual({ saved: 1 });
    const update = statements().find((s) => /^\s*update/i.test(s.sql));
    expect(update?.sql).toContain('t."companyId" = $');
    expect(update?.sql).toContain("RETURNING");
    expect(update?.parameters).toEqual(
      expect.arrayContaining(["co1", "u9", "ict1", "u1", "ict2", null])
    );
    expect(statements().filter((s) => /^\s*update/i.test(s.sql))).toHaveLength(
      1
    );
  });

  it("looks up no employee when every rule clears its owner", async () => {
    const { db, statements } = recordingDatabase([
      [{ id: "ict1" }],
      [{ id: "ict1" }]
    ]);
    const result = await saveAssignmentRules(db, {
      ...who,
      changes: [{ caseTypeId: "ict1", assignee: null }]
    });
    expect(result.data).toEqual({ saved: 1 });
    expect(statements().some((s) => s.sql.includes('from "employee"'))).toBe(
      false
    );
  });
});

describe("countSurvey", () => {
  it("counts each score and ignores chats with no answer", () => {
    expect(countSurvey(["Good", null, "Poor", "Good"])).toEqual({
      good: 2,
      fair: 0,
      poor: 1
    });
  });
});
