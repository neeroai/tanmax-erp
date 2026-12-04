// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { getVisitNeighbors } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { patientServiceRoleClient, postgrestTest } from "./fixtures/local-supabase";

postgrestTest("visit neighbors stay in their company and retain cancelled replacements", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const client = patientServiceRoleClient()!;
  const typeId = `${f.prefix}-visit-type`;
  const previousId = `${f.prefix}-previous`;
  const currentId = `${f.prefix}-current`;
  const rejectedId = `${f.prefix}-rejected`;
  const nextId = `${f.prefix}-next`;

  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${previousId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER}),
          (${currentId}, ${typeId}, ${f.customerId}, '2027-01-05', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET "rescheduledFromId" = ${previousId}
        WHERE id = ${currentId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "rescheduledFromId", "companyId", "createdBy")
        VALUES (${rejectedId}, ${typeId}, ${f.customerId}, '2027-01-06', 'Morning', ${currentId}, ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Declined', "updatedBy" = ${USER}
        WHERE id = ${rejectedId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "rescheduledFromId", "companyId", "createdBy")
        VALUES (${nextId}, ${typeId}, ${f.customerId}, '2027-01-07', 'Morning', ${currentId}, ${f.companyId}, ${USER})`.execute(trx);
    });

    const result = await getVisitNeighbors(client, f.companyId, currentId, previousId);
    expect(result.error).toBeNull();
    expect(result.data?.previous?.id).toBe(previousId);
    expect(result.data?.next.map((visit) => [visit.id, visit.status])).toEqual([
      [rejectedId, "Cancelled"],
      [nextId, "Pending"]
    ]);
    expect(result.data?.hasMore).toBe(false);

    const isolated = await getVisitNeighbors(client, other.companyId, currentId, previousId);
    expect(isolated.error).toBeNull();
    expect(isolated.data).toEqual({ previous: null, next: [], hasMore: false });
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});
