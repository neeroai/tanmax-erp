// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { approveRequest } from "@tanmax/plataforma/approvals.server";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("expiry and approval serialize and release the held resource once", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const typeId = `${f.prefix}-type`;
  const visitId = `${f.prefix}-visit`;
  const requestId = `${f.prefix}-request`;
  const reservationId = `${f.prefix}-reservation`;
  const resourceId = `${f.prefix}-resource`;
  const approvalId = `${f.prefix}-approval`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration"
        ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "approvalRequest" (id, "documentType", "documentId", "companyId", "requestedBy", "createdBy", status)
        VALUES (${approvalId}, 'serviceVisit', ${visitId}, ${f.companyId}, ${USER}, ${USER}, 'Pending')`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description,
        status, "resultVisitId", "idempotencyKey", "requestPayload", "createdBy")
        VALUES (${requestId}, ${f.companyId}, ${f.customerId}, ${typeId}, 'customer', 'customer', 'requester', 'Service',
          'converted', ${visitId}, 'request-key', '{}'::jsonb, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status,
        "startsAt", "endsAt", timezone, "holdExpiresAt", "createdAt", "createdBy")
        VALUES (${reservationId}, ${f.companyId}, ${visitId}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'tentative',
          '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', now() - interval '1 hour', now() - interval '2 hours', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${resourceId}, ${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
        VALUES (${f.companyId}, ${reservationId}, ${resourceId}, '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', ${USER})`.execute(trx);
    });
    await expect(sql`UPDATE "serviceVisit" SET status = 'Scheduled'
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db)).rejects.toThrow(/VISIT_HOLD_EXPIRED/);
    let release!: () => void;
    let signal!: () => void;
    const held = new Promise<void>((resolve) => { signal = resolve; });
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const expired = db.transaction().execute(async (trx) => {
      const result = await sql<{ status: string }>`SELECT service_visit_expire_hold(${f.companyId}, ${reservationId}) AS status`.execute(trx);
      signal();
      await wait;
      return result.rows[0].status;
    });
    await Promise.race([held, expired.then(() => { throw new Error("Expiry released before the race"); })]);
    let settled = false;
    const approving = sql`UPDATE "approvalRequest" SET status = 'Approved'
      WHERE id = ${approvalId} AND "companyId" = ${f.companyId} AND status = 'Pending' RETURNING id`.execute(db)
      .then((result) => { settled = true; return result; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(settled).toBe(false);
    } finally {
      release();
    }
    expect(await expired).toBe("expired");
    expect((await approving).rows).toHaveLength(0);
    const state = await sql<{ visit: string; approval: string; booking: string; blocked: boolean; notices: string }>`
      SELECT v.status AS visit, a.status AS approval, r.status AS booking, x."blocksCapacity" AS blocked,
        (SELECT count(*) FROM "serviceVisitRequestDelivery" d WHERE d."companyId" = ${f.companyId}) AS notices
      FROM "serviceVisit" v JOIN "approvalRequest" a ON a."documentId" = v.id AND a."companyId" = v."companyId"
        JOIN "serviceVisitReservation" r ON r."serviceVisitId" = v.id AND r."companyId" = v."companyId"
        JOIN "serviceVisitReservationResource" x ON x."reservationId" = r.id AND x."companyId" = r."companyId"
      WHERE v.id = ${visitId} AND v."companyId" = ${f.companyId}`.execute(f.db);
    expect(state.rows[0]).toEqual({ visit: "Cancelled", approval: "Cancelled", booking: "expired", blocked: false, notices: "1" });
    const retry = await sql<{ status: string }>`SELECT service_visit_expire_hold(${f.companyId}, ${reservationId}) AS status`.execute(f.db);
    expect(retry.rows[0].status).toBe("skipped");
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});

databaseTest("approval that starts before expiry wins even if expiry waits on it", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const typeId = `${f.prefix}-type`;
  const visitId = `${f.prefix}-visit`;
  const requestId = `${f.prefix}-request`;
  const reservationId = `${f.prefix}-reservation`;
  const resourceId = `${f.prefix}-resource`;
  const approvalId = `${f.prefix}-approval`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "approvalRequest" (id, "documentType", "documentId", "companyId", "requestedBy", "createdBy", status)
        VALUES (${approvalId}, 'serviceVisit', ${visitId}, ${f.companyId}, ${USER}, ${USER}, 'Pending')`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description,
        status, "resultVisitId", "idempotencyKey", "requestPayload", "createdBy")
        VALUES (${requestId}, ${f.companyId}, ${f.customerId}, ${typeId}, 'customer', 'customer', 'requester', 'Service',
          'converted', ${visitId}, 'request-key', '{}'::jsonb, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status,
        "startsAt", "endsAt", timezone, "holdExpiresAt", "createdBy")
        VALUES (${reservationId}, ${f.companyId}, ${visitId}, 'legacy-citas', ${crypto.randomUUID()}::uuid, 'tentative',
          '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', clock_timestamp() + interval '3 seconds', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" (id, "companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${resourceId}, ${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
        VALUES (${f.companyId}, ${reservationId}, ${resourceId}, '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', ${USER})`.execute(trx);
    });
    let release!: () => void;
    let signal!: () => void;
    const held = new Promise<void>((resolve) => { signal = resolve; });
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const approving = db.transaction().execute(async (trx) => {
      const result = await approveRequest(trx, approvalId, USER);
      if (result.error) throw new Error(result.error.message);
      signal();
      await wait;
    });
    await Promise.race([held, approving.then(() => { throw new Error('Approval released before the race'); })]);
    await new Promise((resolve) => setTimeout(resolve, 3200));
    let settled = false;
    const expiring = sql<{ status: string }>`SELECT service_visit_expire_hold(${f.companyId}, ${reservationId}) AS status`.execute(db)
      .then((result) => { settled = true; return result; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(settled).toBe(false);
    } finally {
      release();
    }
    await approving;
    expect((await expiring).rows[0].status).toBe('skipped');
    const state = await sql<{ visit: string; approval: string; booking: string; blocked: boolean; notices: string }>`
      SELECT v.status AS visit, a.status AS approval, r.status AS booking, x."blocksCapacity" AS blocked,
        (SELECT count(*) FROM "serviceVisitRequestDelivery" d WHERE d."companyId" = ${f.companyId}) AS notices
      FROM "serviceVisit" v JOIN "approvalRequest" a ON a."documentId" = v.id AND a."companyId" = v."companyId"
        JOIN "serviceVisitReservation" r ON r."serviceVisitId" = v.id AND r."companyId" = v."companyId"
        JOIN "serviceVisitReservationResource" x ON x."reservationId" = r.id AND x."companyId" = r."companyId"
      WHERE v.id = ${visitId} AND v."companyId" = ${f.companyId}`.execute(f.db);
    expect(state.rows[0]).toEqual({ visit: 'Scheduled', approval: 'Approved', booking: 'scheduled', blocked: true, notices: '1' });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
