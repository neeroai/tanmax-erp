// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { copyStopped } from "./sae-copy-arrival";

const now = Date.parse("2026-12-04T12:00:00Z");

describe("copyStopped", () => {
  it("is quiet while a batch arrived within the last 30 minutes", () => {
    expect(copyStopped(Date.parse("2026-12-04T11:31:00Z"), now)).toBe(false);
  });

  it("raises once nothing arrived for more than 30 minutes", () => {
    expect(copyStopped(Date.parse("2026-12-04T11:29:00Z"), now)).toBe(true);
  });

  it.each([null, Number.NaN])(
    "raises when the copy has no arrival time %s",
    (arrival) => expect(copyStopped(arrival, now)).toBe(true)
  );
});
