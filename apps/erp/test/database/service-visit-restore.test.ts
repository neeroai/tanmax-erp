// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("a restore without replica mode preserves closed visits, pieces and their log", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
    });
    await expect(sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "status", "validatedBy", "validatedAt", "companyId", "createdBy")
      VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', 'Completed', ${USER}, NOW(), ${f.companyId}, ${USER})`.execute(f.db)).rejects.toThrow(/VISIT_STARTS_PENDING/);

    await f.db.transaction().execute(async (trx) => {
      await sql`SET LOCAL app.backup_load = 'on'`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "status", "validatedBy", "validatedAt", "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', 'Completed', ${USER}, NOW(), ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitPiece" (id, "serviceVisitId", label, width, height, "companyId", "createdBy")
        VALUES (${`${f.prefix}-piece`}, ${visitId}, 'Window', 1, 1, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitEvent" (id, "serviceVisitId", "fromStatus", status, "companyId", "createdBy")
        VALUES (${`${f.prefix}-event`}, ${visitId}, 'To Validate', 'Completed', ${f.companyId}, ${USER})`.execute(trx);
    });

    const result = await sql<{ status: string; pieces: number; events: number }>`
      SELECT status::text, (SELECT count(*)::int FROM "serviceVisitPiece" p WHERE p."serviceVisitId" = v.id AND p."companyId" = v."companyId") AS pieces,
        (SELECT count(*)::int FROM "serviceVisitEvent" e WHERE e."serviceVisitId" = v.id AND e."companyId" = v."companyId") AS events
      FROM "serviceVisit" v WHERE v.id = ${visitId} AND v."companyId" = ${f.companyId}`.execute(f.db);
    expect(result.rows).toEqual([{ status: "Completed", pieces: 1, events: 1 }]);
    await expect(sql`INSERT INTO "serviceVisitPiece" ("serviceVisitId", label, width, height, "companyId", "createdBy")
      VALUES (${visitId}, 'Extra', 1, 1, ${f.companyId}, ${USER})`.execute(f.db)).rejects.toThrow(/VISIT_CLOSED/);
  } finally {
    await f.cleanup();
  }
});

databaseTest("an installation without an order is refused during restore", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-installation`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Installation', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
    });
    await expect(sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(f.db)).rejects.toThrow(/VISIT_ORDER_REQUIRED/);
    await expect(f.db.transaction().execute(async (trx) => {
      await sql`SET LOCAL app.backup_load = 'on'`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
    })).rejects.toThrow(/VISIT_ORDER_REQUIRED/);
    const result = await sql<{ count: number }>`SELECT count(*)::int AS count FROM "serviceVisit"
      WHERE id = ${visitId} AND "companyId" = ${f.companyId} AND "salesOrderId" IS NULL`.execute(f.db);
    expect(result.rows).toEqual([{ count: 0 }]);
  } finally {
    await f.cleanup();
  }
});
