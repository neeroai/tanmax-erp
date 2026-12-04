// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import { readAssignmentPages } from "./service.assignment-pages";

it("reads every assignment even when the server caps each page", async () => {
  const records = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const offsets: number[] = [];
  const result = await readAssignmentPages(() => ({
    async range(start) {
      offsets.push(start);
      return {
        data: records.slice(start, start + 1),
        count: records.length,
        error: null
      };
    }
  }));
  expect(result).toEqual({ data: records, count: 3, error: null });
  expect(offsets).toEqual([0, 1, 2]);
});

it("refuses missing counts, duplicates, and counts that change during paging", async () => {
  for (const pages of [
    [{ data: [{ id: "a" }], count: null, error: null }],
    [
      { data: [{ id: "a" }], count: 2, error: null },
      { data: [{ id: "a" }], count: 2, error: null }
    ],
    [
      { data: [{ id: "a" }], count: 2, error: null },
      { data: [{ id: "b" }], count: 3, error: null }
    ],
    [{ data: [], count: 1, error: null }]
  ]) {
    let index = 0;
    const result = await readAssignmentPages(() => ({
      async range() {
        return pages[index++]!;
      }
    }));
    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("PGRST_PAGINATION_INCOMPLETE");
  }
});
