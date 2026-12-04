// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// COT-D2: what blocks Aprobar, from the data v1 has.

import { describe, expect, it } from "vitest";
import { quoteBlockers } from "./quotes.tanmax.bloqueos";

const line = (over: Record<string, unknown> = {}) => ({
  id: "l1",
  sortOrder: 1,
  quantity: [2] as number[] | null,
  unitPrices: [100] as (number | null)[],
  ...over
});

describe("quoteBlockers", () => {
  it("lists none for a priced line with a quantity", () => {
    expect(quoteBlockers({ lines: [line()] })).toEqual([]);
  });

  it("blocks a quote with no lines", () => {
    expect(quoteBlockers({ lines: [] }).map((b) => b.id)).toEqual(["no-lines"]);
  });

  it("blocks a line with no price row, a null price or a price of 0", () => {
    for (const unitPrices of [[], [null], [0]]) {
      const blockers = quoteBlockers({ lines: [line({ unitPrices })] });
      expect(blockers).toEqual([
        expect.objectContaining({ id: "no-price", positions: [1] })
      ]);
    }
  });

  it("blocks a line with no quantity or a quantity of 0", () => {
    for (const quantity of [null, [], [0]]) {
      const blockers = quoteBlockers({ lines: [line({ quantity })] });
      expect(blockers.map((b) => b.id)).toEqual(["no-quantity"]);
    }
  });

  it("names every offending position, in order", () => {
    const blockers = quoteBlockers({
      lines: [
        line({ id: "a", sortOrder: 2, unitPrices: [0] }),
        line({ id: "b", sortOrder: 1, unitPrices: [] }),
        line({ id: "c", sortOrder: 3 })
      ]
    });
    expect(blockers).toEqual([
      expect.objectContaining({ id: "no-price", positions: [1, 2] })
    ]);
  });
});
