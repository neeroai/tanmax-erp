// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("a replacement visit retains the original legacy appointment identity", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const sourceCompany = crypto.randomUUID();
  const sourceUser = crypto.randomUUID();
  const sourceClient = crypto.randomUUID();
  const sourceResource = crypto.randomUUID();
  const typeId = `${f.prefix}-type`;
  const siteId = `${f.prefix}-site`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: sourceCompany, legacyClientId: sourceClient, legacyUserId: sourceUser };
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@booking.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${sourceCompany}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${sourceCompany}::uuid, ${sourceUser}::uuid, ${sourceClient}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId") VALUES (${siteId}, 'Site', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${sourceResource}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
    });
    const request = await createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: siteId,
      locationDraft: null, customerContactId: null, salesOrderId: null, quoteId: null, description: 'Service',
      sourceRef: null, idempotencyKey: `${f.prefix}-submit-link-test`, context: {},
      preferredWindows: [{ startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    expect(request.ok).toBe(true);
    const saved = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${f.companyId}`.execute(db);
    const input = { requestId: saved.rows[0].id, expectedVersion: 0, requiredDate: '2027-01-04',
      startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', holdExpiresAt: '2099-01-01T00:00:00Z', timezone: 'UTC',
      resourceIds: [sourceResource], crewId: null, orderId: null, quoteId: null, title: 'Service', instructions: null,
      destination: 'Gate B', idempotencyKey: 'accept-link-test' };
    const [accepted, replay] = await Promise.all([acceptCustomerVisitRequest(ctx, input), acceptCustomerVisitRequest(ctx, input)]);
    expect(accepted.ok).toBe(true);
    expect(replay).toEqual(accepted);
    const link = await sql<{ requestBooking: string | null; createdBooking: string; requestVisit: string; bookingVisit: string }>`
      SELECT r."targetReservationId" AS "requestBooking", b.id AS "createdBooking", r."resultVisitId" AS "requestVisit", b."serviceVisitId" AS "bookingVisit"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b ON b."serviceVisitId"=r."resultVisitId" AND b."companyId"=r."companyId"
      WHERE r.id=${saved.rows[0].id} AND r."companyId"=${f.companyId}`.execute(db);
    expect(link.rows).toHaveLength(1);
    expect(link.rows[0].requestBooking).toBe(link.rows[0].createdBooking);
    expect(link.rows[0].requestVisit).toBe(link.rows[0].bookingVisit);
    const visit = await sql<{ destination: string | null }>`SELECT destination FROM "serviceVisit"
      WHERE id=${link.rows[0].requestVisit} AND "companyId"=${f.companyId}`.execute(db);
    expect(visit.rows[0].destination).toBe('Gate B');
    const replacement = await sql<{ id: string }>`INSERT INTO "serviceVisit"
      ("companyId","visitTypeId","customerId","customerLocationId","customerContactId","visitDate",slot,
       "crewId","salesOrderId",billable,notes,destination,"rescheduledFromId","createdBy")
      SELECT "companyId","visitTypeId","customerId","customerLocationId","customerContactId",'2027-01-05',slot,
       "crewId","salesOrderId",billable,notes,destination,id,${USER}
      FROM "serviceVisit" WHERE id=${link.rows[0].requestVisit} AND "companyId"=${f.companyId} RETURNING id`.execute(db);
    const identities = await sql<{ original: string | null; replacement: string | null; foreign: string | null }>`SELECT
      public.service_visit_legacy_appointment_id(${f.companyId},${link.rows[0].requestVisit})::text AS original,
      public.service_visit_legacy_appointment_id(${f.companyId},${replacement.rows[0].id})::text AS replacement,
      public.service_visit_legacy_appointment_id(${`${f.companyId}-foreign`},${replacement.rows[0].id})::text AS foreign`.execute(db);
    expect(identities.rows[0]).toEqual({ original: accepted.ok ? accepted.id : null,
      replacement: accepted.ok ? accepted.id : null, foreign: null });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL "app.backup_load" = 'on'`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId","serviceVisitId","externalId","createdBy")
        VALUES (${f.companyId},${replacement.rows[0].id},${crypto.randomUUID()}::uuid,${USER})`.execute(trx);
      const ambiguous = await sql<{ id: string | null }>`SELECT public.service_visit_legacy_appointment_id(${f.companyId},${replacement.rows[0].id})::text AS id`.execute(trx);
      expect(ambiguous.rows[0].id).toBeNull();
      await sql`DELETE FROM "serviceVisitLegacyAppointment" WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${replacement.rows[0].id}`.execute(trx);
    });
    await sql`INSERT INTO "serviceVisitReservation"
      ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"holdExpiresAt","replacesExternalId","createdBy")
      SELECT ${f.companyId},${replacement.rows[0].id},integration,${crypto.randomUUID()}::uuid,'tentative',
        '2027-01-05T09:00:00Z'::timestamptz,'2027-01-05T10:00:00Z'::timestamptz,'UTC','2099-01-01T00:00:00Z'::timestamptz,"externalId",${USER}
      FROM "serviceVisitReservation" WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER}
      WHERE id=${replacement.rows[0].id} AND "companyId"=${f.companyId}`.execute(db);
    const source = await sql<{ status: string; rescheduled: string; cancelled: string }>`
      SELECT b.status,(SELECT count(*) FROM "serviceVisitRequestEvent" e WHERE e."requestId"=r.id AND e."companyId"=r."companyId" AND e."eventType"='visit_rescheduled') AS rescheduled,
        (SELECT count(*) FROM "serviceVisitRequestEvent" e WHERE e."requestId"=r.id AND e."companyId"=r."companyId" AND e."eventType"='visit_cancelled') AS cancelled
      FROM "serviceVisitReservation" b JOIN "serviceVisitRequest" r ON r."targetReservationId"=b.id AND r."companyId"=b."companyId"
      WHERE b.id=${link.rows[0].createdBooking} AND b."companyId"=${f.companyId}`.execute(db);
    expect(source.rows).toEqual([{ status: 'rescheduled', rescheduled: '1', cancelled: '0' }]);
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
