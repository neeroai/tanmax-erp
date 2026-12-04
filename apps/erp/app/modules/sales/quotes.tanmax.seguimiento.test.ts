// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  closeMark,
  followUpSummary,
  followUpValidator,
  quoteRefusalCode,
  sortByClose
} from "./quotes.tanmax.seguimiento";

// Expected values: tanmax-admin lib/contextos/cotizaciones/seguimiento (R6-R10).
describe("closeMark", () => {
  const today = "2026-12-30";
  it("is past before today, soon through today + 3, none after", () => {
    expect(closeMark("2026-12-29", today)).toBe("past");
    expect(closeMark("2026-12-30", today)).toBe("soon");
    expect(closeMark("2027-01-02", today)).toBe("soon");
    expect(closeMark("2027-01-03", today)).toBeNull();
  });
  it("is null without a date or a day", () => {
    expect(closeMark(null, today)).toBeNull();
    expect(closeMark("2026-12-30", null)).toBeNull();
  });
});

describe("sortByClose", () => {
  it("puts the closest first and no date last, stable", () => {
    const rows = [
      { id: "a", d: null },
      { id: "b", d: "2026-12-20" },
      { id: "c", d: "2026-12-05" },
      { id: "d", d: null }
    ];
    expect(sortByClose(rows, (r) => r.d).map((r) => r.id)).toEqual([
      "c",
      "b",
      "a",
      "d"
    ]);
  });
});

describe("followUpValidator", () => {
  it("reads the form's values", () => {
    expect(
      followUpValidator.parse({
        received: "no",
        doubts: "  precio ",
        expectedCloseDate: "2026-12-20"
      })
    ).toEqual({
      received: false,
      doubts: "precio",
      expectedCloseDate: "2026-12-20"
    });
  });
  it("refuses saying nothing, and a date that does not exist", () => {
    expect(
      followUpValidator.safeParse({
        received: "",
        doubts: "  ",
        expectedCloseDate: ""
      }).success
    ).toBe(false);
    expect(
      followUpValidator.safeParse({ expectedCloseDate: "2026-02-31" }).success
    ).toBe(false);
  });
});

describe("followUpSummary", () => {
  it("keeps the folio's date and doubts, and this revision's received", () => {
    const base = { folio: "COT-1", doubts: null, expectedCloseDate: null };
    const rows = [
      { ...base, quoteId: "rev2", received: null, doubts: "color" },
      {
        ...base,
        quoteId: "rev1",
        received: true,
        expectedCloseDate: "2026-12-20"
      }
    ];
    expect(followUpSummary(rows, "rev2")).toEqual({
      received: null,
      doubts: "color",
      expectedCloseDate: "2026-12-20"
    });
    expect(followUpSummary(rows, "rev1").received).toBe(true);
  });
});

describe("quoteRefusalCode", () => {
  it("reads only the codes it knows", () => {
    expect(quoteRefusalCode("QUOTE_DISCARD_PENDING: x")).toBe(
      "QUOTE_DISCARD_PENDING"
    );
    expect(quoteRefusalCode("OTHER_THING: x")).toBeNull();
    expect(quoteRefusalCode(null)).toBeNull();
  });
});
