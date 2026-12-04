// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect, it } from "vitest";
import {
  IN_PLACE_SKIPPED_TABLES,
  RESEED_SKIPPED_TABLES,
} from "../inngest/functions/tasks/company-backup";
import { selectExportableTables, type TableInfo } from "./schema";

it("keeps technician links out of exports and never overwrites identity mappings on restore or reseed", () => {
  const tokenTable: TableInfo = {
    name: "serviceVisitTechnicianAccess",
    columns: [],
    scope: { kind: "direct", column: "companyId" },
    scopeColumn: "companyId",
    pkColumns: ["id", "companyId"],
    uniqueColumns: [],
    hasId: true,
    foreignKeys: [],
  };
  const result = selectExportableTables({ schemaVersion: "synthetic", tables: [tokenTable] });
  expect(result.exportable).toEqual([]);
  expect(result.excludedTables).toEqual(["serviceVisitTechnicianAccess"]);
  expect(IN_PLACE_SKIPPED_TABLES.has("serviceVisitTechnicianIdentity")).toBe(true);
  expect(RESEED_SKIPPED_TABLES).toContain("serviceVisitTechnicianIdentity");
  expect(IN_PLACE_SKIPPED_TABLES.has("serviceVisitTechnicianIdentityEvent")).toBe(true);
  expect(RESEED_SKIPPED_TABLES).toContain("serviceVisitTechnicianIdentityEvent");
});
