// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { NotificationEvent } from "@carbon/notifications";
import { describe, expect, it } from "vitest";
import {
  assignedNotice,
  buildDailySummaries,
  closeProposedNotice,
  customerRepliedNotice,
  followUpNeedsNotice,
  isSummaryTime,
  localMoment,
  overdueNeedsNotice,
  overdueNotice,
  ticketLabel
} from "./inbox-notices";

const ref = {
  companyId: "c1",
  conversationId: "ic_1",
  ticketNumber: 1183,
  subject: "Cotización persianas"
};

describe("schedule time math", () => {
  // 2026-12-01 is a Tuesday. 14:00 UTC = 08:00 in Mexico City (UTC-6).
  const at = (iso: string) => Date.parse(iso);

  it("reads the company's local day, hour and ISO weekday", () => {
    expect(
      localMoment(at("2026-12-01T14:00:00Z"), "America/Mexico_City")
    ).toEqual({
      day: "2026-12-01",
      hour: 8,
      isoWeekday: 2
    });
    // Sunday late evening in Mexico is already Monday in UTC.
    expect(
      localMoment(at("2026-12-07T03:30:00Z"), "America/Mexico_City")
    ).toEqual({
      day: "2026-12-06",
      hour: 21,
      isoWeekday: 7
    });
  });

  it("sends the summary at 08:00 company time on weekdays only", () => {
    const tz = "America/Mexico_City";
    expect(isSummaryTime(localMoment(at("2026-12-01T14:00:00Z"), tz))).toBe(
      true
    );
    expect(isSummaryTime(localMoment(at("2026-12-01T15:00:00Z"), tz))).toBe(
      false
    );
    // Saturday 08:00 Mexico.
    expect(isSummaryTime(localMoment(at("2026-12-05T14:00:00Z"), tz))).toBe(
      false
    );
    // The same UTC instant is 08:00 only in one zone.
    expect(isSummaryTime(localMoment(at("2026-12-01T14:00:00Z"), "UTC"))).toBe(
      false
    );
  });
});

describe("notice dedupe decisions", () => {
  const due = 1_000;
  const row = {
    status: "Open",
    assignee: "u1",
    responseDueMs: due,
    overdueNoticeForMs: null as number | null,
    nowMs: 2_000
  };

  it("sends overdue once per due time", () => {
    expect(overdueNeedsNotice(row)).toBe(true);
    expect(overdueNeedsNotice({ ...row, overdueNoticeForMs: due })).toBe(false);
    // A new due time (the customer wrote again later) is a new notice.
    expect(
      overdueNeedsNotice({
        ...row,
        responseDueMs: 1_500,
        overdueNoticeForMs: due
      })
    ).toBe(true);
  });

  it("does not send overdue before the time, closed, or with nobody to tell", () => {
    expect(overdueNeedsNotice({ ...row, nowMs: 500 })).toBe(false);
    expect(overdueNeedsNotice({ ...row, status: "Closed" })).toBe(false);
    expect(overdueNeedsNotice({ ...row, assignee: null })).toBe(false);
    expect(overdueNeedsNotice({ ...row, responseDueMs: null })).toBe(false);
  });

  const follow = {
    status: "Open",
    recipient: "u1",
    followUpDate: "2026-12-01",
    followUpNoticeFor: null as string | null,
    today: "2026-12-01",
    morningPassed: true
  };

  it("sends the follow-up once the business day has started, once per day", () => {
    expect(followUpNeedsNotice(follow)).toBe(true);
    expect(followUpNeedsNotice({ ...follow, morningPassed: false })).toBe(
      false
    );
    expect(
      followUpNeedsNotice({ ...follow, followUpNoticeFor: "2026-12-01" })
    ).toBe(false);
    expect(followUpNeedsNotice({ ...follow, followUpDate: "2026-12-02" })).toBe(
      false
    );
    // A missed day is still told, once.
    expect(followUpNeedsNotice({ ...follow, followUpDate: "2026-11-28" })).toBe(
      true
    );
    expect(followUpNeedsNotice({ ...follow, recipient: null })).toBe(false);
  });
});

describe("ticket notices", () => {
  it("renders the ticket number and subject", () => {
    expect(ticketLabel(1183, "Cotización")).toBe("Ticket #1183 · Cotización");
    expect(ticketLabel(null, null)).toBe("Ticket");
    const n = assignedNotice({ ...ref, recipients: ["u1"], from: "u2" });
    expect(n).toMatchObject({
      event: NotificationEvent.InboxAssigned,
      documentId: "ic_1",
      recipient: { type: "users", userIds: ["u1"] },
      from: "u2"
    });
    expect(n?.title).toContain("#1183");
    expect(n?.title).toContain("Cotización persianas");
  });

  it("never tells the actor, and sends nothing with no recipient", () => {
    expect(
      assignedNotice({ ...ref, recipients: ["u2"], from: "u2" })
    ).toBeNull();
    expect(customerRepliedNotice({ ...ref, recipients: [] })).toBeNull();
    const n = closeProposedNotice({
      ...ref,
      recipients: ["a", "a", "b", "me"],
      from: "me",
      note: " Delivered "
    });
    expect(n?.recipient).toEqual({ type: "users", userIds: ["a", "b"] });
    expect(n?.body).toBe("Delivered");
  });

  it("names the due day of an overdue ticket", () => {
    const n = overdueNotice({
      ...ref,
      recipients: ["u1"],
      dueDay: "2026-11-30"
    });
    expect(n?.event).toBe(NotificationEvent.InboxOverdue);
    expect(n?.body).toContain("2026");
  });
});

describe("daily summary", () => {
  const row = (
    userId: string,
    o: Partial<{
      overdue: number;
      team: number;
      customer: number;
      proposed: number;
    }> = {}
  ) => ({
    companyId: "c1",
    userId,
    overdue: 0,
    team: 0,
    customer: 0,
    proposed: 0,
    ...o
  });
  const base = {
    authorizers: [] as { companyId: string; userId: string }[],
    proposedByCompany: new Map<string, number>(),
    dayByCompany: new Map([["c1", "2026-12-01"]])
  };

  it("counts per person and skips people with nothing", () => {
    const out = buildDailySummaries({
      ...base,
      rows: [
        row("u1", { overdue: 2, team: 5, customer: 3, proposed: 1 }),
        row("u2")
      ]
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.data.recipient).toEqual({ type: "user", userId: "u1" });
    expect(out[0]?.data.title).toBe("Inbox summary: 9 open tickets");
    expect(out[0]?.data.body).toBe(
      "Overdue: 2 · With the team: 5 · Waiting on the customer: 3 · Proposed to close: 1"
    );
    expect(out[0]?.idempotencyKey).toBe("inbox-summary:c1:u1:2026-12-01");
  });

  it("gives authorizers the company's proposed-to-close count, even with no tickets of their own", () => {
    const out = buildDailySummaries({
      ...base,
      rows: [row("u1", { team: 1 })],
      authorizers: [
        { companyId: "c1", userId: "u1" },
        { companyId: "c1", userId: "boss" }
      ],
      proposedByCompany: new Map([["c1", 4]])
    });
    expect(out.map((n) => n.data.recipient)).toEqual([
      { type: "user", userId: "boss" },
      { type: "user", userId: "u1" }
    ]);
    expect(out[0]?.data.body).toContain("To authorize: 4");
    expect(out[0]?.data.title).toBe("Inbox summary: closes to authorize");
    expect(out[1]?.data.body).toContain("To authorize: 4");
  });

  it("sends no authorize line when nothing is proposed", () => {
    const out = buildDailySummaries({
      ...base,
      rows: [row("u1", { team: 1 })],
      authorizers: [{ companyId: "c1", userId: "u1" }]
    });
    expect(out[0]?.data.body).not.toContain("To authorize");
  });
});
