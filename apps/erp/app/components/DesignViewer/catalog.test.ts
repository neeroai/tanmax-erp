// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { designCatalog } from "./catalog";

// The viewer at /x/design shows every Carbon component the inventory measured
// (DS-5): a component added to the inventory without a viewer entry, or one
// removed from it, turns this red.
const inventoryRows = () =>
  readFileSync(
    join(__dirname, "../../../../../docs/design/inventario-carbon.md"),
    "utf8"
  )
    .split("\n")
    .flatMap((line) => line.match(/^\| `([^`]+)` \|/)?.[1] ?? []);

describe("design viewer catalog", () => {
  it("lists exactly the components of the Carbon inventory", () => {
    const rows = inventoryRows();
    expect(rows).toHaveLength(123);
    expect(designCatalog.map((entry) => entry.file).sort()).toEqual(
      [...rows].sort()
    );
  });
});
