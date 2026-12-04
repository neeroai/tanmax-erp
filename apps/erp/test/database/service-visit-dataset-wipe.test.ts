// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { parseDate } from "@internationalized/date";
import { Pool } from "pg";
import { expect } from "vitest";
import { satellite } from "../../../../packages/database/src/datasets/data/satellite";
import { deleteDatasetServiceVisits, wipeCompanyBusinessData } from "../../../../packages/database/src/datasets/wipe";
import { emptyRefs, type Ctx } from "../../../../packages/database/src/datasets/types";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("dataset wipe deletes verified visit resources before nulling their target", async () => {
  const f = await alwaysPostFixture();
  const pool = new Pool({ connectionString: process.env.SUPABASE_DB_URL });
  const client = await pool.connect();
  const visit = `${f.prefix}-visit`;
  const type = `${f.prefix}-type`;
  const resource = `${f.prefix}-resource`;
  const reservation = `${f.prefix}-reservation`;
  const closed = `${f.prefix}-closed`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visit}, ${type}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${closed}, ${type}, ${f.customerId}, '2027-01-05', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitPiece" ("companyId", "serviceVisitId", label, width, height, "createdBy")
        VALUES (${f.companyId}, ${closed}, 'Piece', 10, 20, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Cancelled', "updatedBy" = ${USER}
        WHERE id = ${closed} AND "companyId" = ${f.companyId} AND status = 'Pending'`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
        VALUES (${reservation}, ${f.companyId}, ${visit}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'scheduled',
          '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, reason, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
        VALUES (${f.companyId}, ${reservation}, ${crypto.randomUUID()}::uuid, 'customer', ${crypto.randomUUID()}, 'declined', 'Different time', 1, now(), now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${resource}, ${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
        VALUES (${f.companyId}, ${reservation}, ${resource}, '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', ${USER})`.execute(trx);
    });
    await expect(sql`DELETE FROM "serviceVisit" WHERE id = ${closed} AND "companyId" = ${f.companyId}`.execute(f.db))
      .rejects.toThrow(/VISIT_CLOSED/);
    await expect(sql`DELETE FROM "serviceVisitEvent" WHERE "serviceVisitId" = ${closed} AND "companyId" = ${f.companyId}`.execute(f.db))
      .rejects.toThrow(/VISIT_LOG_IMMUTABLE/);
    await client.query("BEGIN");
    await client.query(`SET LOCAL "app.sync_in_progress" = 'true'`);
    // A reservation still references the visit. The failed delete must roll
    // back to its savepoint, including the transaction-local bypass marker.
    await expect(deleteDatasetServiceVisits(client, f.companyId)).rejects.toMatchObject({ code: '23503' });
    const afterFailure = await client.query<{ marker: string }>("SELECT current_setting('app.backup_load', true) AS marker");
    expect(afterFailure.rows[0].marker).not.toBe('on');
    const context: Ctx = {
      client,
      companyId: f.companyId,
      companyGroupId: f.groupId,
      locationId: f.locationId,
      userId: USER,
      dataset: satellite,
      anchor: parseDate("2027-01-04"),
      timeZone: "UTC",
      refs: emptyRefs(),
      log: () => {}
    };
    await wipeCompanyBusinessData(context);
    const result = await client.query<{ resources: string; assignments: string }>(
      `SELECT (SELECT count(*) FROM "serviceVisitResource" WHERE "companyId" = $1)::text AS resources,
              (SELECT count(*) FROM "serviceVisitReservationResource" WHERE "companyId" = $1)::text AS assignments`, [f.companyId]);
    expect(result.rows[0]).toEqual({ resources: '0', assignments: '0' });
    const confirmations = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM "serviceVisitLegacyConfirmation" WHERE "companyId" = $1`, [f.companyId]);
    expect(confirmations.rows[0].count).toBe('0');
    const remaining = await client.query<{ visits: string; pieces: string; events: string; marker: string }>(
      `SELECT (SELECT count(*) FROM "serviceVisit" WHERE "companyId" = $1)::text AS visits,
        (SELECT count(*) FROM "serviceVisitPiece" WHERE "companyId" = $1)::text AS pieces,
        (SELECT count(*) FROM "serviceVisitEvent" WHERE "companyId" = $1)::text AS events,
        current_setting('app.backup_load', true) AS marker`, [f.companyId]);
    expect(remaining.rows[0]).toMatchObject({ visits: '0', pieces: '0', events: '0' });
    expect(remaining.rows[0].marker).not.toBe('on');
  } finally {
    await client.query("ROLLBACK");
    client.release();
    await pool.end();
    await f.cleanup();
  }
});
