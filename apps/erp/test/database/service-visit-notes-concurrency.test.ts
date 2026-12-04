// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { updateServiceVisit } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("concurrent note edits keep the winner and reject a stale draft", async () => {
  const f = await alwaysPostFixture();
  const concurrent = await connectLocalTestDatabase({ maxConnections: 2 });
  const visitId = `${f.prefix}-notes-visit`;
  const typeId = `${f.prefix}-notes-type`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
    });
    const write = (notes: string) => updateServiceVisit(concurrent, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedNotes: null, set: { notes }
    });
    const results = await Promise.all([write("First"), write("Second")]);
    expect(results.filter((result) => result.ok && result.value.updated)).toHaveLength(1);
    expect(results.filter((result) => result.ok && !result.value.updated)).toHaveLength(1);
    const current = await sql<{ notes: string }>`SELECT notes FROM "serviceVisit"
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(["First", "Second"]).toContain(current.rows[0].notes);
    const retry = await updateServiceVisit(f.db, {
      companyId: f.companyId, serviceVisitId: visitId, userId: USER,
      expectedNotes: current.rows[0].notes, set: { notes: "Updated" }
    });
    expect(retry).toEqual({ ok: true, value: { updated: true } });
  } finally {
    await concurrent.destroy();
    await f.cleanup();
  }
});
