// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  currentRevisionId,
  isCurrentRevision,
  REVISABLE_STATUSES,
  revisionRefusal
} from "./quotes.tanmax.revisiones";

describe("isCurrentRevision", () => {
  it("is current when no other revision is higher", () => {
    expect(isCurrentRevision(0, [0])).toBe(true);
    expect(isCurrentRevision(2, [0, 1, 2])).toBe(true);
  });

  it("is not current when a higher revision exists", () => {
    expect(isCurrentRevision(0, [0, 1])).toBe(false);
    expect(isCurrentRevision(1, [2, 0, 1])).toBe(false);
  });

  it("is current when the list is empty", () => {
    expect(isCurrentRevision(0, [])).toBe(true);
  });

  it("names the current revision", () => {
    expect(currentRevisionId([1, 3, 2])).toBe(3);
    expect(currentRevisionId([])).toBe(0);
  });
});

describe("revisionRefusal", () => {
  const current = { status: "Sent", revisionId: 1, revisionIds: [0, 1] };
  const old = { status: "Sent", revisionId: 0, revisionIds: [0, 1] };

  it("lets the current revision act", () => {
    for (const action of ["status", "finalize", "convert", "partida"] as const)
      expect(revisionRefusal(action, current)).toBeNull();
  });

  it("refuses every action but delete on a replaced revision", () => {
    for (const action of [
      "status",
      "finalize",
      "convert",
      "partida",
      "revise"
    ] as const)
      expect(revisionRefusal(action, old)).toMatch(/replaced/i);
  });

  it("revises only Sent, Viewed and Accepted", () => {
    expect(REVISABLE_STATUSES).toEqual(["Sent", "Viewed", "Accepted"]);
    for (const status of REVISABLE_STATUSES)
      expect(revisionRefusal("revise", { ...current, status })).toBeNull();
    for (const status of ["Draft", "Approved", "Lost", "Cancelled", "Expired"])
      expect(revisionRefusal("revise", { ...current, status })).not.toBeNull();
  });

  it("refuses a revision once the quote has an order", () => {
    for (const status of ["Ordered", "Partial"])
      expect(revisionRefusal("revise", { ...current, status })).toMatch(
        /order/i
      );
  });

  it("deletes only a Draft, revisions included", () => {
    expect(
      revisionRefusal("delete", {
        status: "Draft",
        revisionId: 2,
        revisionIds: [0, 1, 2]
      })
    ).toBeNull();
    for (const status of ["Sent", "Accepted", "Ordered", "Lost"])
      expect(revisionRefusal("delete", { ...current, status })).not.toBeNull();
  });
});
