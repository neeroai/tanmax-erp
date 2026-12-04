// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import { reorder } from "./quotes.tanmax.orden";

describe("partidas order (COT-B19)", () => {
  it("moves one line and numbers them all from 1", () => {
    expect(reorder(["a", "b", "c"], "a", 2)).toEqual({ b: 1, c: 2, a: 3 });
    expect(reorder(["a", "b", "c"], "c", 0)).toEqual({ c: 1, a: 2, b: 3 });
    expect(reorder(["a", "b", "c"], "a", 1)).toEqual({ b: 1, a: 2, c: 3 });
  });

  it("does nothing when the line does not move or is not there", () => {
    expect(reorder(["a", "b"], "a", 0)).toBeNull();
    expect(reorder(["a", "b"], "a", -1)).toBeNull();
    expect(reorder(["a", "b"], "b", 2)).toBeNull();
    expect(reorder(["a", "b"], "z", 1)).toBeNull();
  });
});
