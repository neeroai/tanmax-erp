// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { getTabStatuses, quoteTabs } from "./quotes.tanmax";
import {
  canTransition,
  EDITABLE_STATUSES,
  TANMAX_TRANSITIONS
} from "./quotes.tanmax.estados";

const ALL = [
  "Measuring",
  "Technical Exception",
  "Draft",
  "Approved",
  "Sent",
  "Viewed",
  "Accepted",
  "Ordered",
  "Partial",
  "Lost",
  "Cancelled",
  "Expired",
  "Discard Requested"
];
const TERMINAL = ["Ordered", "Partial", "Lost", "Cancelled", "Expired"];

describe("quote state machine", () => {
  it("allows Draft to Technical Exception", () => {
    expect(canTransition("Draft", "Technical Exception")).toBe(true);
  });
  it("terminal statuses have no exits", () => {
    for (const s of TERMINAL) {
      expect(TANMAX_TRANSITIONS[s]).toEqual([]);
      for (const to of ALL) expect(canTransition(s, to)).toBe(false);
    }
  });
  it("a sent quote is immutable: Sent to Draft is refused", () => {
    expect(canTransition("Sent", "Draft")).toBe(false);
  });
  it("allows Discard Requested to Cancelled", () => {
    expect(canTransition("Discard Requested", "Cancelled")).toBe(true);
  });
  it("covers all 13 statuses", () => {
    expect(Object.keys(TANMAX_TRANSITIONS).sort()).toEqual([...ALL].sort());
  });
  it("only review states are editable", () => {
    expect([...EDITABLE_STATUSES]).toEqual(["Draft", "Technical Exception"]);
  });
});

describe("quotes.tanmax tabs", () => {
  it("nomedir tab contains Technical Exception", () => {
    expect(getTabStatuses("nomedir")).toContain("Technical Exception");
  });
  it("each status is in exactly one tab other than todas", () => {
    for (const s of ALL) {
      const tabs = quoteTabs.filter(
        (t) =>
          t.key !== "todas" && (t.statuses as readonly string[]).includes(s)
      );
      expect(tabs, s).toHaveLength(1);
    }
  });
});
