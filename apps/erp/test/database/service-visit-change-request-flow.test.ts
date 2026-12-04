// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { approveRequest, rejectRequest } from "@tanmax/plataforma/approvals.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { acceptCustomerVisitRequest, approveCustomerCancellation, createLegacyCustomerVisitRequest, createLegacyCustomerVisitChangeRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

async function exerciseChangeFlow(withRule: boolean) {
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
    const booking = await sql<{ externalId: string; version: number; status: string }>`SELECT "externalId"::text, version, status
      FROM "serviceVisitReservation" WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const change = { kind: 'reschedule', bookingId: booking.rows[0].externalId, reason: 'Another day',
      preferredWindows: [{ startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }],
      idempotencyKey: `${f.prefix}-change-request-1` };
    expect(await createLegacyCustomerVisitChangeRequest(db, actor, { ...change, idempotencyKey: `${f.prefix}-submit-link-test` }))
      .toEqual({ ok: false, reason: 'conflict' });
    const [submitted, retried] = await Promise.all([
      createLegacyCustomerVisitChangeRequest(db, actor, change), createLegacyCustomerVisitChangeRequest(db, actor, change)
    ]);
    expect(submitted.ok).toBe(true);
    expect(retried).toEqual(submitted);
    expect(await createLegacyCustomerVisitChangeRequest(db, actor, { ...change, reason: 'Different' }))
      .toEqual({ ok: false, reason: 'conflict' });
    expect(await createLegacyCustomerVisitChangeRequest(db, { ...actor, customerId: `${f.prefix}-wrong` }, { ...change, idempotencyKey: 'foreign-change' }))
      .toEqual({ ok: false, reason: 'forbidden' });
    const linked = await sql<{ requestType: string; reservation: string; status: string; version: number; windows: string; events: string }>`
      SELECT r."requestType",r."targetReservationId" AS reservation,b.status,b.version,
        (SELECT count(*) FROM "serviceVisitRequestWindow" w WHERE w."requestId"=r.id AND w."companyId"=r."companyId") AS windows,
        (SELECT count(*) FROM "serviceVisitRequestEvent" e WHERE e."requestId"=r.id AND e."companyId"=r."companyId") AS events
      FROM "serviceVisitRequest" r JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
      JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
      WHERE r."companyId"=${f.companyId} AND m."externalRequestId"=${submitted.ok ? submitted.id : crypto.randomUUID()}::uuid`.execute(db);
    expect(linked.rows).toEqual([{ requestType: 'reschedule', reservation: link.rows[0].createdBooking,
      status: booking.rows[0].status, version: booking.rows[0].version, windows: '1', events: '1' }]);
    const cancellation = await createLegacyCustomerVisitChangeRequest(db, actor, {
      kind: 'cancellation', bookingId: booking.rows[0].externalId, reason: 'Cancel', idempotencyKey: `${f.prefix}-cancel-request-1` });
    expect(cancellation.ok).toBe(true);
    if (!cancellation.ok) throw new Error('cancellation request missing');
    const cancellationRow = await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
      WHERE "companyId"=${f.companyId} AND "externalRequestId"=${cancellation.id}::uuid`.execute(db);
    let decision = { requestId: cancellationRow.rows[0].id, expectedVersion: 0, expectedBookingVersion: booking.rows[0].version,
      reason: 'Approved', idempotencyKey: 'approve-cancellation-1' };
    const extra = await sql<{ id: string }>`INSERT INTO "serviceVisitReservation"
      ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"createdBy")
      VALUES (${f.companyId},${link.rows[0].requestVisit},'legacy-citas',${crypto.randomUUID()}::uuid,'scheduled',
        '2027-01-04T09:00:00Z','2027-01-04T10:00:00Z','UTC',${USER}) RETURNING id`.execute(db);
    expect(await approveCustomerCancellation(ctx, decision)).toEqual({ ok: false, reason: 'unreconciled' });
    await sql`DELETE FROM "serviceVisitReservation" WHERE id=${extra.rows[0].id} AND "companyId"=${f.companyId}`.execute(db);
    expect(await approveCustomerCancellation(ctx, { ...decision, expectedBookingVersion: booking.rows[0].version + 1 }))
      .toEqual({ ok: false, reason: 'conflict' });
    if (withRule) {
      await sql`INSERT INTO "approvalRule" ("companyId","documentType","createdBy")
        VALUES (${f.companyId},'serviceVisit',${USER})`.execute(db);
      const competing = await createLegacyCustomerVisitChangeRequest(db, actor, {
        kind: 'cancellation', bookingId: booking.rows[0].externalId, reason: 'Another request', idempotencyKey: `${f.prefix}-cancel-request-rival` });
      if (!competing.ok) throw new Error('competing cancellation request missing');
      const competingRow = await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
        WHERE "companyId"=${f.companyId} AND "externalRequestId"=${competing.id}::uuid`.execute(db);
      const rivalDecision = { ...decision, requestId: competingRow.rows[0].id, idempotencyKey: 'approve-cancellation-rival' };
      const outcomes = await Promise.all([
        approveCustomerCancellation(ctx, decision), approveCustomerCancellation(ctx, rivalDecision)
      ]);
      expect(outcomes.filter((value) => value.ok)).toHaveLength(1);
      expect(outcomes.filter((value) => !value.ok)).toEqual([{ ok: false, reason: 'conflict' }]);
      if (!outcomes[0].ok) decision = rivalDecision;
      const pending = await sql<{ approvalId: string; status: string; bookingStatus: string }>`
        SELECT r."changeApprovalId" AS "approvalId",r.status::text,b.status AS "bookingStatus"
        FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
        WHERE r.id=${decision.requestId} AND r."companyId"=${f.companyId}`.execute(db);
      expect(pending.rows[0]).toMatchObject({ status: 'accepted', bookingStatus: 'scheduled' });
      await expect(sql`UPDATE "serviceVisit" SET status='Cancelled',reason='Out of band',"updatedBy"=${staff}
        WHERE id=${link.rows[0].requestVisit} AND "companyId"=${f.companyId}`.execute(db)).rejects.toThrow();
      const pendingDelivery = await sql<{ recipientType: string; recipientId: string }>`
        SELECT d."recipientType",d."recipientId" FROM "serviceVisitRequestDelivery" d
        JOIN "serviceVisitRequestEvent" e ON e.id=d."eventId" AND e."companyId"=d."companyId"
        WHERE e."companyId"=${f.companyId} AND e."requestId"=${decision.requestId} AND e."eventType"='cancellation_approval_requested'`.execute(db);
      expect(pendingDelivery.rows).toEqual([{ recipientType: 'internal', recipientId: 'citas_approvers' }]);
      await expect(sql`UPDATE "approvalRequest" SET status='Approved',"decisionBy"=${staff}
        WHERE id=${pending.rows[0].approvalId} AND "companyId"=${f.companyId}`.execute(db)).rejects.toThrow();
      expect((await rejectRequest(db, pending.rows[0].approvalId, staff)).error).not.toBeNull();
      expect(await rejectRequest(db, pending.rows[0].approvalId, staff, 'Not approved')).toEqual({ error: null });
      await expect(sql`UPDATE "approvalRequest" SET status='Approved'
        WHERE id=${pending.rows[0].approvalId} AND "companyId"=${f.companyId}`.execute(db)).rejects.toThrow();
      const rejected = await sql<{ status: string; version: number; bookingStatus: string }>`
        SELECT r.status::text,r.version,b.status AS "bookingStatus" FROM "serviceVisitRequest" r
        JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
        WHERE r.id=${decision.requestId} AND r."companyId"=${f.companyId}`.execute(db);
      expect(rejected.rows[0]).toEqual({ status: 'rejected', version: 2, bookingStatus: 'scheduled' });
      const next = await createLegacyCustomerVisitChangeRequest(db, actor, {
        kind: 'cancellation', bookingId: booking.rows[0].externalId, reason: 'Cancel again', idempotencyKey: `${f.prefix}-cancel-request-2` });
      if (!next.ok) throw new Error('second cancellation request missing');
      const nextRow = await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
        WHERE "companyId"=${f.companyId} AND "externalRequestId"=${next.id}::uuid`.execute(db);
      decision = { ...decision, requestId: nextRow.rows[0].id, idempotencyKey: 'approve-cancellation-2' };
    }
    const [approved, approvedAgain] = await Promise.all([
      approveCustomerCancellation(ctx, decision), approveCustomerCancellation(ctx, decision)
    ]);
    expect(approved).toEqual({ ok: true, requestId: decision.requestId, version: 1 });
    expect(approvedAgain).toEqual(approved);
    if (withRule) {
      const pending = await sql<{ approvalId: string }>`SELECT "changeApprovalId" AS "approvalId" FROM "serviceVisitRequest"
        WHERE id=${decision.requestId} AND "companyId"=${f.companyId}`.execute(db);
      expect(await approveRequest(db, pending.rows[0].approvalId, staff)).toEqual({ error: null });
    }
    const ended = await sql<{ status: string; requestStatus: string; eventCount: string }>`
      SELECT b.status,r.status::text AS "requestStatus",(SELECT count(*) FROM "serviceVisitRequestEvent" e
        WHERE e."companyId"=r."companyId" AND e."requestId"=r.id AND e."eventType"=${withRule ? 'cancellation_approval_decided' : 'cancellation_approved'}) AS "eventCount"
      FROM "serviceVisitReservation" b JOIN "serviceVisitRequest" r ON r."targetReservationId"=b.id AND r."companyId"=b."companyId"
      WHERE r.id=${decision.requestId} AND r."companyId"=${f.companyId}`.execute(db);
    expect(ended.rows).toEqual([{ status: 'cancelled', requestStatus: 'converted', eventCount: '1' }]);
  } finally {
    await db.destroy();
    await f.cleanup();
  }
}

databaseTest("a customer cancellation moves the reservation when no rule applies", () => exerciseChangeFlow(false));
databaseTest("a customer cancellation follows Carbon's approval rule", () => exerciseChangeFlow(true));
