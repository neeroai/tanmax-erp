// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect } from "vitest";
import { getCompanyTableCatalog } from "../../../../packages/jobs/src/backups/schema";
import { assertWipeSafe } from "../../../../packages/jobs/src/inngest/functions/tasks/company-backup";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("inherited resources remain exportable and safe to wipe in the live catalog", async () => {
  const db = await connectLocalTestDatabase();
  try {
    const catalog = await getCompanyTableCatalog(db);
    const table = catalog.tables.find((item) => item.name === "serviceVisitReservationResource");
    expect(table?.columns.find((column) => column.name === "inheritedFromId")?.isNullable).toBe(true);
    expect(table?.foreignKeys).toContainEqual({ column: "inheritedFromId", refTable: "serviceVisitReservationResource", refColumn: "id" });
    const booking = catalog.tables.find((item) => item.name === "serviceVisitReservation");
    expect(booking?.columns.find((column) => column.name === "deferredCrewId")?.isNullable).toBe(true);
    expect(booking?.foreignKeys).toContainEqual({ column: "deferredCrewId", refTable: "crew", refColumn: "id" });
    expect(assertWipeSafe(catalog)).toEqual({ ok: true });
  } finally {
    await db.destroy();
  }
});
