// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import {
  IN_PLACE_SKIPPED_TABLES,
  RESEED_SKIPPED_TABLES
} from "../inngest/functions/tasks/company-backup";
import { selectExportableTables, type TableInfo } from "./schema";
import { assertNoForeignServiceVisitBridge } from "./service-visit-bridge";

it("keeps request snapshots for own restores and refuses copying them to another company", () => {
  const table: TableInfo = {
    name: "serviceVisitLegacyRequestSnapshot",
    columns: [],
    scope: { kind: "direct", column: "companyId" },
    scopeColumn: "companyId",
    pkColumns: ["id", "companyId"],
    uniqueColumns: [],
    hasId: true,
    foreignKeys: []
  };
  expect(
    selectExportableTables({
      schemaVersion: "synthetic",
      tables: [table]
    }).exportable.map((value) => value.name)
  ).toEqual([table.name]);
  expect(IN_PLACE_SKIPPED_TABLES.has(table.name)).toBe(false);
  expect(RESEED_SKIPPED_TABLES).toContain(table.name);
  const backup = {
    manifest: { tables: [{ name: table.name, rows: 1 }] },
    data: { [table.name]: [{}] }
  };
  expect(() => assertNoForeignServiceVisitBridge(backup, false)).not.toThrow();
  expect(() => assertNoForeignServiceVisitBridge(backup, true)).toThrow(
    /explicit reconciliation/
  );
});
