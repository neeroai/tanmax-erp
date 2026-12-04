// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { visitActions } from "./service.visits";

describe("field progress", () => {
  it("offers arrival before finish and permits finish after arrival", () => {
    expect(visitActions({ status: "In Progress", arrivedAt: null })).toEqual([
      "arrive",
      "notDone"
    ]);
    expect(
      visitActions({ status: "In Progress", arrivedAt: "2026-12-03T15:00:00Z" })
    ).toEqual(["finish", "notDone"]);
  });
});
