// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest, decideCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("visit notice events freeze their actual facts and roll back with the event", async () => {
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
      destination: null, idempotencyKey: 'accept-link-test' };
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
    const facts = async (eventType: string) => (await sql<{ facts: Record<string, unknown> }>`SELECT s.facts FROM "serviceVisitRequestNoticeSnapshot" s
      JOIN "serviceVisitRequestEvent" e ON e.id=s."eventId" AND e."companyId"=s."companyId"
      WHERE s."companyId"=${f.companyId} AND s."requestId"=${saved.rows[0].id} AND e."eventType"=${eventType}`.execute(db)).rows;
    const converted = await facts('converted');
    expect(converted).toHaveLength(1);
    expect(converted[0].facts).toMatchObject({ eventType: 'converted', requestStatus: 'converted', recipientType: 'customer',
      recipientId: sourceClient, typeName: 'Service', worksiteName: 'Site', reservationId: link.rows[0].createdBooking,
      reservationStatus: 'scheduled', visitId: link.rows[0].requestVisit, visitStatus: 'Scheduled', timezone: 'UTC',
      startsAt: '2027-01-04T09:00:00.000000Z', endsAt: '2027-01-04T10:00:00.000000Z',
      calendarIdentityCertified: false, attachmentsCertified: false });
    await sql`UPDATE "serviceVisitType" SET name='Edited' WHERE id=${typeId} AND "companyId"=${f.companyId}`.execute(db);
    expect((await facts('converted'))[0].facts.typeName).toBe('Service');
    await seed(f, async (trx) => {
      await sql`UPDATE "serviceVisit" SET status='Cancelled', reason='Customer cancelled', "updatedBy"=${staff}
        WHERE id=${link.rows[0].requestVisit} AND "companyId"=${f.companyId}`.execute(trx);
    });
    const cancelled = await facts('visit_cancelled');
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0].facts).toMatchObject({ eventType: 'visit_cancelled', typeName: 'Edited', reason: 'Customer cancelled',
      reservationStatus: 'cancelled', visitId: link.rows[0].requestVisit, visitStatus: 'Cancelled', recipientId: sourceClient,
      calendarIdentityCertified: false, attachmentsCertified: false });
    const second = await createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: siteId,
      locationDraft: null, customerContactId: null, salesOrderId: null, quoteId: null, description: 'Service',
      sourceRef: null, idempotencyKey: `${f.prefix}-submit-rejection-test`, context: {},
      preferredWindows: [{ startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    if (!second.ok) throw new Error('second request missing');
    const secondId = (await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
      WHERE "companyId"=${f.companyId} AND "externalRequestId"=${second.id}::uuid`.execute(db)).rows[0].id;
    expect((await decideCustomerVisitRequest(ctx, { requestId: secondId, expectedVersion: 0, to: 'rejected',
      reason: 'No capacity', idempotencyKey: 'reject-notice-test' })).ok).toBe(true);
    const rejected = await sql<{ facts: Record<string, unknown> }>`SELECT s.facts FROM "serviceVisitRequestNoticeSnapshot" s
      JOIN "serviceVisitRequestEvent" e ON e.id=s."eventId" AND e."companyId"=s."companyId"
      WHERE s."companyId"=${f.companyId} AND s."requestId"=${secondId} AND e."eventType"='rejected'`.execute(db);
    expect(rejected.rows[0].facts).toMatchObject({ eventType: 'rejected', reason: 'No capacity', recipientId: sourceClient,
      visitId: null, reservationId: null, attachmentsCertified: false });
    await expect(db.transaction().execute(async (trx) => {
      const cmd = await sql<{ id: string }>`INSERT INTO "serviceVisitRequestCommand"
        ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
        VALUES (${f.companyId}, ${saved.rows[0].id}, 'employee', ${staff}, 'rollback-test', 'rollback-test', '{}'::jsonb, '{}'::jsonb, ${staff}) RETURNING id`.execute(trx);
      const event = await sql<{ id: string }>`INSERT INTO "serviceVisitRequestEvent"
        ("companyId", "requestId", "commandId", "eventType", "toStatus", version, "createdBy")
        VALUES (${f.companyId}, ${saved.rows[0].id}, ${cmd.rows[0].id}, 'withdrawn', 'withdrawn', 2, ${staff}) RETURNING id`.execute(trx);
      const inside = await sql`SELECT id FROM "serviceVisitRequestNoticeSnapshot" WHERE "companyId"=${f.companyId} AND "eventId"=${event.rows[0].id}`.execute(trx);
      expect(inside.rows).toHaveLength(1);
      throw new Error('synthetic rollback');
    })).rejects.toThrow('synthetic rollback');
    expect(await facts('withdrawn')).toHaveLength(0);

  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
