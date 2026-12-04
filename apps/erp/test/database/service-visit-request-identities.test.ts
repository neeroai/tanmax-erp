// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("reservation identities remain distinct and company scoped", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const typeId = `${f.prefix}-type`;
  const otherTypeId = `${other.prefix}-type`;
  const visitId = `${f.prefix}-visit`;
  const reservationId = `${f.prefix}-reservation`;
  const requestId = `${f.prefix}-request`;
  const firstExternalId = crypto.randomUUID();
  const secondExternalId = crypto.randomUUID();
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", "createdBy")
        VALUES (${reservationId}, ${f.companyId}, ${visitId}, 'legacy-citas', ${firstExternalId}::uuid, ${USER}),
          (${`${reservationId}-2`}, ${f.companyId}, ${visitId}, 'legacy-citas', ${secondExternalId}::uuid, ${USER})`.execute(trx);
    });
    await seed(other, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${otherTypeId}, 'Service', 'Service', ${other.companyId}, ${USER})`.execute(trx);
    });
    const reservations = await sql<{ externalId: string }>`SELECT "externalId" FROM "serviceVisitReservation"
      WHERE "companyId" = ${f.companyId} AND "serviceVisitId" = ${visitId}`.execute(f.db);
    expect(reservations.rows.map((r) => r.externalId).sort()).toEqual([firstExternalId, secondExternalId].sort());
    await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", "requestType", source, "requesterType", "requesterId", description, "targetReservationId", "idempotencyKey", "requestPayload", "createdBy")
      VALUES (${requestId}, ${f.companyId}, ${f.customerId}, ${typeId}, 'reschedule', 'customer', 'customer', 'actor', 'Change', ${reservationId}, 'request-key', '{}'::jsonb, ${USER})`.execute(f.db);
    await sql`INSERT INTO "serviceVisitRequestWindow" ("companyId", "requestId", rank, "startsAt", "endsAt", timezone, "createdBy")
      VALUES (${f.companyId}, ${requestId}, 1, '2027-01-05T09:00:00Z', '2027-01-05T10:00:00Z', 'America/Mexico_City', ${USER})`.execute(f.db);

    await expect(sql`INSERT INTO "serviceVisitReservation" ("companyId", "serviceVisitId", integration, "externalId", "createdBy")
      VALUES (${f.companyId}, ${visitId}, 'legacy-citas', ${firstExternalId}::uuid, ${USER})`.execute(f.db)).rejects.toMatchObject({ code: "23505" });
    await expect(sql`INSERT INTO "serviceVisitReservation" ("companyId", "serviceVisitId", integration, "externalId", "createdBy")
      VALUES (${other.companyId}, ${visitId}, 'legacy-citas', ${crypto.randomUUID()}::uuid, ${USER})`.execute(f.db)).rejects.toMatchObject({ code: "23503" });
    await expect(sql`INSERT INTO "serviceVisitRequest" ("companyId", "customerId", "visitTypeId", "requestType", source, "requesterType", "requesterId", description, "targetReservationId", "idempotencyKey", "requestPayload", "createdBy")
      VALUES (${other.companyId}, ${other.customerId}, ${otherTypeId}, 'reschedule', 'customer', 'customer', 'actor', 'Change', ${reservationId}, 'request-key', '{}'::jsonb, ${USER})`.execute(f.db)).rejects.toMatchObject({ code: "23503" });
    await expect(sql`INSERT INTO "serviceVisitRequestWindow" ("companyId", "requestId", rank, "startsAt", "endsAt", timezone, "createdBy")
      VALUES (${f.companyId}, ${requestId}, 1, '2027-01-05T10:00:00Z', '2027-01-05T11:00:00Z', 'America/Mexico_City', ${USER})`.execute(f.db)).rejects.toMatchObject({ code: "23505" });
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});
