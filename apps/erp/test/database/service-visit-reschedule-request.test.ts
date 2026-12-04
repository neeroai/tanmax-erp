// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { approveRequest, rejectRequest } from "@tanmax/plataforma/approvals.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest, createLegacyCustomerVisitChangeRequest, rescheduleCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

async function exerciseReschedule(mode: 'immediate' | 'approved' | 'rejected' | 'expired') {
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
    const old = await sql<{ externalId: string; version: number }>`SELECT "externalId"::text,version FROM "serviceVisitReservation"
      WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const change = await createLegacyCustomerVisitChangeRequest(db, actor, {
      kind: 'reschedule', bookingId: old.rows[0].externalId, reason: 'New day', idempotencyKey: `${f.prefix}-reschedule-submit`,
      preferredWindows: [{ startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }]
    });
    if (!change.ok) throw new Error('reschedule request missing');
    const row = await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
      WHERE "companyId"=${f.companyId} AND "externalRequestId"=${change.id}::uuid`.execute(db);
    if (mode !== 'immediate') await sql`INSERT INTO "approvalRule" ("companyId","documentType","createdBy")
      VALUES (${f.companyId},'serviceVisit',${USER})`.execute(db);
    const command = { ...input, requestId: row.rows[0].id, expectedVersion: 0, expectedBookingVersion: old.rows[0].version,
      requiredDate: '2027-01-05', startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T10:00:00Z', idempotencyKey: 'resolve-reschedule' };
    const extra = await sql<{ id: string }>`INSERT INTO "serviceVisitReservation"
      ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"createdBy")
      VALUES (${f.companyId},${link.rows[0].requestVisit},'legacy-citas',${crypto.randomUUID()}::uuid,'scheduled',
        '2027-01-04T09:00:00Z','2027-01-04T10:00:00Z','UTC',${USER}) RETURNING id`.execute(db);
    expect(await rescheduleCustomerVisitRequest(ctx, command)).toEqual({ ok: false, reason: 'unreconciled' });
    await sql`DELETE FROM "serviceVisitReservation" WHERE id=${extra.rows[0].id} AND "companyId"=${f.companyId}`.execute(db);
    expect(await rescheduleCustomerVisitRequest(ctx, { ...command, expectedBookingVersion: old.rows[0].version + 1 }))
      .toEqual({ ok: false, reason: 'conflict' });
    const alternate = { ...command, idempotencyKey: 'resolve-reschedule-rival' };
    const [first, second] = await Promise.all([rescheduleCustomerVisitRequest(ctx, command), rescheduleCustomerVisitRequest(ctx, alternate)]);
    expect([first, second].filter((result) => result.ok)).toHaveLength(1);
    expect([first, second].filter((result) => !result.ok)).toEqual([{ ok: false, reason: 'conflict' }]);
    const moved = first.ok ? first : second;
    const replayed = await rescheduleCustomerVisitRequest(ctx, first.ok ? command : alternate);
    expect(replayed).toEqual(moved);
    if (!moved.ok) throw new Error('reschedule failed');
    expect(moved.appointmentId).toBe(accepted.ok ? accepted.id : null);
    expect(moved.waits).toBe(mode !== 'immediate');
    const state = () => sql<{ oldStatus: string; newStatus: string; requestStatus: string; approvalId: string | null }>`
      SELECT original.status AS "oldStatus",replacement.status AS "newStatus",r.status::text AS "requestStatus",r."changeApprovalId" AS "approvalId"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" original ON original.id=r."targetReservationId" AND original."companyId"=r."companyId"
      JOIN "serviceVisitReservation" replacement ON replacement."serviceVisitId"=r."resultVisitId" AND replacement."companyId"=r."companyId"
      WHERE r.id=${row.rows[0].id} AND r."companyId"=${f.companyId}`.execute(db);
    if (mode !== 'immediate') {
      const waiting = (await state()).rows[0];
      expect(waiting).toMatchObject({ oldStatus: 'scheduled', newStatus: 'tentative', requestStatus: 'accepted' });
      if (!waiting.approvalId) throw new Error('approval missing');
      await expect(sql`UPDATE "serviceVisit" SET status='Cancelled',reason='Out of band',"updatedBy"=${staff}
        WHERE id=${link.rows[0].requestVisit} AND "companyId"=${f.companyId}`.execute(db)).rejects.toThrow();
      expect((await state()).rows[0]).toMatchObject({ oldStatus: 'scheduled', newStatus: 'tentative', requestStatus: 'accepted' });
      if (mode === 'approved') {
        const late = await sql<{ id: string }>`INSERT INTO "serviceVisitReservation"
          ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"createdBy")
          VALUES (${f.companyId},${link.rows[0].requestVisit},'legacy-citas',${crypto.randomUUID()}::uuid,'scheduled',
            '2027-01-04T09:00:00Z','2027-01-04T10:00:00Z','UTC',${USER}) RETURNING id`.execute(db);
        expect((await approveRequest(db, waiting.approvalId, staff)).error).not.toBeNull();
        expect((await state()).rows[0]).toMatchObject({ oldStatus: 'scheduled', newStatus: 'tentative', requestStatus: 'accepted' });
        await sql`DELETE FROM "serviceVisitReservation" WHERE id=${late.rows[0].id} AND "companyId"=${f.companyId}`.execute(db);
        expect(await approveRequest(db, waiting.approvalId, staff)).toEqual({ error: null });
      }
      if (mode === 'rejected') expect(await rejectRequest(db, waiting.approvalId, staff, 'Declined')).toEqual({ error: null });
      if (mode === 'expired') {
        await sql`UPDATE "serviceVisitReservation" SET "createdAt"=now()-interval '2 minutes',"holdExpiresAt"=now()-interval '1 minute'
          WHERE "companyId"=${f.companyId} AND "externalId"=${moved.bookingId}::uuid`.execute(db);
        const expired = await sql<{ result: string }>`SELECT public.service_visit_expire_hold(${f.companyId},b.id) AS result
          FROM "serviceVisitReservation" b WHERE b."companyId"=${f.companyId} AND b."externalId"=${moved.bookingId}::uuid`.execute(db);
        expect(expired.rows[0].result).toBe('expired');
      }
    }
    expect((await state()).rows[0]).toMatchObject(mode === 'immediate' || mode === 'approved'
      ? { oldStatus: 'rescheduled', newStatus: 'scheduled', requestStatus: 'converted' }
      : { oldStatus: 'scheduled', newStatus: mode === 'expired' ? 'expired' : 'cancelled', requestStatus: mode });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
}

databaseTest('rescheduling moves the booking without an approval rule', () => exerciseReschedule('immediate'));
databaseTest('rescheduling follows an approved Carbon decision', () => exerciseReschedule('approved'));
databaseTest('a rejected reschedule preserves the original booking', () => exerciseReschedule('rejected'));
databaseTest('an expired reschedule hold preserves the original booking', () => exerciseReschedule('expired'));
