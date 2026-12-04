// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { closedVisitStatuses, visitStatuses } from "../service/service.visits";
import {
  canClose,
  canSetFollowUp,
  foldAccents,
  followUpKind,
  groupOf,
  idsBetween,
  isCountedOpen,
  likePattern,
  listSearch,
  localDay,
  openVisitStatuses,
  type OverdueReason,
  overdueReason,
  pageCount,
  parseListState,
  parseSearch,
  parseView,
  stepIndex,
  waitsForPerson
} from "./inbox.utils";

const NOW = "2026-12-01T15:00:00+00:00";
const TODAY = "2026-12-01";

describe("overdueReason", () => {
  const due = (responseDueAt: string | null, followUpDate: string | null) => ({
    responseDueAt,
    followUpDate
  });

  it("is response when the response was due before now", () => {
    expect(overdueReason(due("2026-12-01T14:59:59Z", null), NOW, TODAY)).toBe(
      "response"
    );
  });

  it("is not overdue when the response is due exactly now", () => {
    expect(overdueReason(due("2026-12-01T15:00:00Z", null), NOW, TODAY)).toBe(
      null
    );
  });

  it("is followUp when the follow-up day is before today", () => {
    expect(overdueReason(due(null, "2026-11-30"), NOW, TODAY)).toBe("followUp");
  });

  it("is not overdue when the follow-up day is today", () => {
    expect(overdueReason(due(null, "2026-12-01"), NOW, TODAY)).toBe(null);
  });

  it("names the response first when both are late", () => {
    expect(
      overdueReason(due("2026-11-30T10:00:00Z", "2026-11-29"), NOW, TODAY)
    ).toBe("response");
  });

  it("is not overdue with neither date", () => {
    expect(overdueReason(due(null, null), NOW, TODAY)).toBe(null);
  });
});

describe("groupOf", () => {
  const row = (
    overdue: OverdueReason | null,
    closeProposedAt: string | null,
    waitingSince: string | null
  ) => ({ overdueReason: overdue, closeProposedAt, waitingSince });

  it.each([
    [
      "overdue beats proposed and waiting",
      row("response", "t", "t"),
      "overdue"
    ],
    ["a follow-up overdue is overdue", row("followUp", null, null), "overdue"],
    ["proposed beats waiting", row(null, "t", "t"), "proposed"],
    ["waiting on the team", row(null, null, "t"), "team"],
    ["nothing pending is the customer's", row(null, null, null), "customer"]
  ])("%s", (_name, conv, group) => {
    expect(groupOf(conv)).toBe(group);
  });
});

describe("isCountedOpen", () => {
  const base = {
    channel: "Email" as const,
    attendedBy: "Person" as const,
    status: "Open" as const,
    isSpam: false,
    isNoise: false
  };

  it("counts an open email", () => {
    expect(isCountedOpen(base)).toBe(true);
  });

  it("counts an internal ticket even when the agent flag is set", () => {
    expect(
      isCountedOpen({ ...base, channel: "Internal", attendedBy: "Agent" })
    ).toBe(true);
  });

  it("counts WhatsApp only while a person attends it", () => {
    expect(isCountedOpen({ ...base, channel: "WhatsApp" })).toBe(true);
    expect(
      isCountedOpen({ ...base, channel: "WhatsApp", attendedBy: "Agent" })
    ).toBe(false);
    for (const channel of ["Instagram", "Messenger"] as const) {
      expect(waitsForPerson({ channel, attendedBy: "Agent" })).toBe(false);
      expect(waitsForPerson({ channel, attendedBy: "Person" })).toBe(true);
    }
    expect(waitsForPerson({ channel: "WhatsApp", attendedBy: "Agent" })).toBe(
      false
    );
  });

  it.each([{ status: "Closed" as const }, { isSpam: true }, { isNoise: true }])(
    "does not count %o",
    (override) => {
      expect(isCountedOpen({ ...base, ...override })).toBe(false);
    }
  );
});

describe("canClose", () => {
  const conv = { channel: "Email" as const, assignee: "u1" };

  it("is open to anyone when the company does not keep closing to authorizers", () => {
    expect(
      canClose({ userId: "u2", direction: "None" }, conv, {
        onlyAuthorizerCloses: false
      })
    ).toBe(true);
  });

  it("lets an authorizer with Edit on direction close", () => {
    expect(
      canClose({ userId: "u2", direction: "Edit" }, conv, {
        onlyAuthorizerCloses: true
      })
    ).toBe(true);
  });

  it("refuses direction at View only", () => {
    expect(
      canClose({ userId: "u2", direction: "View" }, conv, {
        onlyAuthorizerCloses: true
      })
    ).toBe(false);
  });

  it("lets the assignee close an internal ticket but not an email", () => {
    const actor = { userId: "u1", direction: "None" as const };
    const settings = { onlyAuthorizerCloses: true };
    expect(
      canClose(actor, { channel: "Internal", assignee: "u1" }, settings)
    ).toBe(true);
    expect(canClose(actor, conv, settings)).toBe(false);
    expect(
      canClose(actor, { channel: "Internal", assignee: "u9" }, settings)
    ).toBe(false);
  });
});

describe("canSetFollowUp", () => {
  const mine = { userId: "u1", direction: "None" as const };

  it("lets the assignee set it when nobody has", () => {
    expect(canSetFollowUp(mine, { assignee: "u1", followUpSetBy: null })).toBe(
      true
    );
  });

  it("lets the assignee move a day they set themselves", () => {
    expect(
      canSetFollowUp(mine, {
        assignee: "u1",
        followUpSetBy: "u1",
        followUpSetByAuthorizer: false
      })
    ).toBe(true);
  });

  it("refuses the assignee when an authorizer set the day", () => {
    expect(
      canSetFollowUp(mine, {
        assignee: "u1",
        followUpSetBy: "u7",
        followUpSetByAuthorizer: true
      })
    ).toBe(false);
  });

  it("refuses someone who is not the assignee", () => {
    expect(canSetFollowUp(mine, { assignee: "u2", followUpSetBy: null })).toBe(
      false
    );
  });

  it("always lets an authorizer", () => {
    expect(
      canSetFollowUp(
        { userId: "u7", direction: "View" },
        { assignee: "u2", followUpSetBy: "u8", followUpSetByAuthorizer: true }
      )
    ).toBe(true);
  });
});

describe("parseSearch", () => {
  it("reads #1183 as a ticket number", () => {
    expect(parseSearch(" #1183 ")).toEqual({
      by: "ticket",
      ticketNumber: 1183
    });
  });

  it("reads other text as a text search", () => {
    expect(parseSearch("Ana López")).toEqual({ by: "text", text: "Ana López" });
    expect(parseSearch("#abc")).toEqual({ by: "text", text: "#abc" });
  });

  it("is nothing for blank input", () => {
    expect(parseSearch("   ")).toBe(null);
    expect(parseSearch(undefined)).toBe(null);
  });

  it("escapes LIKE wildcards in the text", () => {
    expect(likePattern("50%_off")).toBe("%50\\%\\_off%");
    expect(foldAccents("Álvaro ÑUÑO Güemes")).toBe("alvaro nuno guemes");
  });
});

describe("parseView", () => {
  it.each([
    ["direction", "direction"],
    ["person:u1", "person:u1"],
    ["account:iac1", "account:iac1"],
    ["person:", "mine"],
    ["bogus", "mine"],
    [null, "mine"]
  ])("reads %s as %s", (value, view) => {
    expect(parseView(value)).toBe(view);
  });
});

describe("parseListState", () => {
  it("falls back to the defaults", () => {
    expect(
      parseListState(new URLSearchParams("view=nope&tab=x&page=-3"))
    ).toEqual({
      view: "mine",
      tab: "Open",
      channel: null,
      order: "lastActivity",
      q: "",
      group: null,
      page: 0
    });
  });

  it("reads every parameter", () => {
    const state = parseListState(
      new URLSearchParams(
        "view=person:u1&tab=All&channel=Email&order=followUp&q=%20%231183%20&group=team&page=2"
      )
    );
    expect(state).toMatchObject({
      view: "person:u1",
      tab: "All",
      channel: "Email",
      order: "followUp",
      q: "#1183",
      group: "team",
      page: 2
    });
  });
});

describe("listSearch", () => {
  const base = parseListState(new URLSearchParams());

  it("is empty for the defaults", () => {
    expect(listSearch(base)).toBe("");
  });

  it("leaves the group when the view changes", () => {
    const state = { ...base, group: "team" as const, page: 1 };
    expect(listSearch(state, { view: "team" })).toBe("?view=team");
  });

  it("keeps the group when only the page moves", () => {
    const state = { ...base, group: "team" as const, page: 1 };
    expect(listSearch(state, { page: 2 })).toBe("?group=team&page=2");
  });

  it("starts an expanded group at its first page", () => {
    const state = { ...base, group: "team" as const, page: 3 };
    expect(listSearch(state, { group: "overdue" })).toBe("?group=overdue");
  });

  it("keeps the search text and drops a blank one", () => {
    expect(listSearch(base, { q: "#12" })).toBe("?q=%2312");
    expect(listSearch({ ...base, q: "a" }, { q: "  " })).toBe("");
  });
});

describe("followUpKind", () => {
  it("places a day against today", () => {
    expect(followUpKind("2026-11-30", TODAY)).toBe("past");
    expect(followUpKind("2026-12-01", TODAY)).toBe("today");
    expect(followUpKind("2026-12-02", TODAY)).toBe("tomorrow");
    expect(followUpKind("2026-12-03", TODAY)).toBe("later");
  });

  it("tomorrow crosses a month end", () => {
    expect(followUpKind("2027-01-01", "2026-12-31")).toBe("tomorrow");
  });
});

describe("localDay", () => {
  it("is the day in the given zone", () => {
    expect(localDay("2026-12-01T02:30:00Z", "America/Bogota")).toBe(
      "2026-11-30"
    );
    expect(localDay("2026-12-01T02:30:00Z", "UTC")).toBe("2026-12-01");
  });
});

describe("idsBetween", () => {
  const ids = ["a", "b", "c", "d"];

  it("returns the range in list order whichever way it was drawn", () => {
    expect(idsBetween(ids, 1, 3)).toEqual(["b", "c", "d"]);
    expect(idsBetween(ids, 3, 1)).toEqual(["b", "c", "d"]);
  });

  it("is only the clicked row when there is no anchor", () => {
    expect(idsBetween(ids, -1, 2)).toEqual(["c"]);
  });
});

describe("stepIndex", () => {
  it("lands on the ends on the first press and stops there", () => {
    expect(stepIndex(-1, 1, 3)).toBe(0);
    expect(stepIndex(-1, -1, 3)).toBe(2);
    expect(stepIndex(2, 1, 3)).toBe(2);
    expect(stepIndex(0, -1, 3)).toBe(0);
    expect(stepIndex(0, 1, 3)).toBe(1);
  });

  it("is nothing for an empty list", () => {
    expect(stepIndex(-1, 1, 0)).toBe(-1);
  });
});

describe("pageCount", () => {
  it("is a page for a part of one and at least one", () => {
    expect(pageCount(0)).toBe(1);
    expect(pageCount(100)).toBe(1);
    expect(pageCount(101)).toBe(2);
    expect(pageCount(250)).toBe(3);
  });
});

describe("openVisitStatuses", () => {
  it("is every non-closed visit status", () => {
    const expected = visitStatuses.filter(
      (s) => !closedVisitStatuses.includes(s)
    );
    expect([...openVisitStatuses]).toEqual(expected);
  });
});
