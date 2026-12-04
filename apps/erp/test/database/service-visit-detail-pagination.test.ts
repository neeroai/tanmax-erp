// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { getServiceVisitEvents, getServiceVisitPieces } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { patientServiceRoleClient, postgrestTest } from "./fixtures/local-supabase";

postgrestTest("visit detail reads every piece and event without crossing a company", async () => {
  const client = patientServiceRoleClient()!;
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitPiece" (id, "serviceVisitId", label, width, height, "companyId", "createdBy")
        SELECT ${`${f.prefix}-piece-`} || lpad(n::text, 4, '0'), ${visitId}, 'Window', 1, 1, ${f.companyId}, ${USER}
        FROM generate_series(1, 1001) n`.execute(trx);
      await sql`INSERT INTO "serviceVisitEvent" (id, "serviceVisitId", status, "companyId", "createdBy")
        SELECT ${`${f.prefix}-event-`} || lpad(n::text, 4, '0'), ${visitId}, 'Pending', ${f.companyId}, ${USER}
        FROM generate_series(1, 1001) n`.execute(trx);
    });
    const [pieces, events, otherPieces, otherEvents] = await Promise.all([
      getServiceVisitPieces(client, f.companyId, visitId),
      getServiceVisitEvents(client, f.companyId, visitId),
      getServiceVisitPieces(client, other.companyId, visitId),
      getServiceVisitEvents(client, other.companyId, visitId)
    ]);
    expect(pieces.error).toBeNull();
    expect(events.error).toBeNull();
    expect(otherPieces.error).toBeNull();
    expect(otherEvents.error).toBeNull();
    expect(pieces.data).toHaveLength(1001);
    // The insert of the visit also records its initial state.
    expect(events.data).toHaveLength(1002);
    expect(otherPieces.data).toEqual([]);
    expect(otherEvents.data).toEqual([]);
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});
