// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext, NO_ORIGIN, type ServiceContext } from "@carbon/api/service-fn.server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { redis } from "@carbon/kv";
import { expect, vi } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { decideServiceVisit, getServiceVisit, rescheduleLegacyOfficeVisit } from "../../app/modules/service/service.server";
import { legacyVisitClient } from "../../app/utils/legacy-visits-client.server";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

const legacyOrigin = vi.hoisted(() => {
  process.env.LEGACY_VISITS_SUPABASE_URL = "https://legacy.synthetic.invalid";
  process.env.LEGACY_VISITS_SUPABASE_SERVICE_ROLE_KEY = "synthetic-key";
  return "https://legacy.synthetic.invalid";
});

// The legacy Supabase project is outside this process: its staff table is answered here as PostgREST would, and every other request goes through.
function stubLegacyStaff(staff: () => Array<Record<string, unknown>>) {
  const realFetch = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== legacyOrigin) return realFetch(input, init);
    const matched = staff().filter((row) => [...url.searchParams].every(([key, value]) => !value.startsWith("eq.") || String(row[key]) === value.slice(3)));
    const data = matched.slice(0, 2);
    return new Response(JSON.stringify(data), { headers: { "content-type": "application/json", "content-range": data.length ? `0-${data.length - 1}/${matched.length}` : "*/0" } });
  });
}

async function runOfficeReschedule(authorizer: boolean) {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const sourceCompany = crypto.randomUUID();
  const sourceUser = crypto.randomUUID();
  const sourceClient = crypto.randomUUID();
  const sourceResource = crypto.randomUUID();
  const sourceOtherResource = crypto.randomUUID();
  const sourceStaff = crypto.randomUUID();
  const typeId = `${f.prefix}-type`;
  const siteId = `${f.prefix}-site`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: sourceCompany, legacyClientId: sourceClient, legacyUserId: sourceUser };
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  let role = authorizer ? 'admin' : 'executive';
  let canAuthorize = authorizer;
  const holderId = crypto.randomUUID(), holderAuth = crypto.randomUUID();
  let duplicateHolder = false;
  stubLegacyStaff(() => {
    const rows: Array<Record<string, unknown>> = [{ id: sourceStaff, auth_user_id: staff, role, active: true, puede_autorizar: canAuthorize }];
    if (!canAuthorize || duplicateHolder) rows.push({ id: holderId, auth_user_id: holderAuth, role: 'admin', active: true, puede_autorizar: true });
    return rows;
  });
  const legacy = legacyVisitClient(legacyOrigin, "synthetic-key") as SupabaseClient;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@booking.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (${`${f.prefix}-employee`},'Employee',${f.companyId},'Admin')`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${staff},${f.companyId},${`${f.prefix}-employee`},true)`.execute(trx);
      await sql`SET LOCAL session_replication_role=origin`.execute(trx);
      await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy") VALUES (${f.companyId},${staff},'Service','service.visits','Edit',${USER})`.execute(trx);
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
        VALUES (${f.companyId}, ${sourceResource}::uuid, 'facility', ${f.locationId}, now(), ${USER}),
          (${f.companyId}, ${sourceOtherResource}::uuid, 'facility', ${f.otherLocationId}, now(), ${USER})`.execute(trx);
    });
    const request = await createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: siteId,
      locationDraft: null, customerContactId: null, salesOrderId: null, quoteId: null, description: 'Service',
      sourceRef: null, idempotencyKey: `${f.prefix}-submit-link-test`, context: {},
      preferredWindows: [{ startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    expect(request.ok).toBe(true);
    const saved = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${f.companyId}`.execute(db);
    const input = { requestId: saved.rows[0].id, expectedVersion: 0, requiredDate: '2027-01-04',
      startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', holdExpiresAt: '2099-01-01T00:00:00Z', timezone: 'UTC',
      resourceIds: [sourceResource, sourceOtherResource], crewId: null, orderId: null, quoteId: null, title: 'Service', instructions: null,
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
    const booking = await sql<{ externalId: string }>`SELECT "externalId"::text FROM "serviceVisitReservation"
      WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const original = await sql<{ version: number }>`SELECT version FROM "serviceVisitReservation"
      WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const move = { bookingId: booking.rows[0].externalId, expectedBookingVersion: original.rows[0].version,
      requiredDate: '2027-01-05', startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T10:00:00Z',
      holdExpiresAt: '2099-01-01T00:00:00Z', timezone: 'UTC', resourceIds: [sourceResource, sourceOtherResource], crewId: null,
      reason: 'Customer called', idempotencyKey: `${f.prefix}-office-move-test` };
    const carbon = createClient('http://127.0.0.1:39871', 'synthetic-key', { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => { const headers = new Headers(init?.headers); headers.delete('authorization'); headers.delete('apikey');
        return fetch(String(input).replace('/rest/v1/', '/'), { ...init, headers }); } } });
    const staffContext = createServiceContext({ actor: { type: 'user', role: 'employee', userId: staff,
      permissions: { 'service.visits': { view: [f.companyId], create: [f.companyId], update: [f.companyId], delete: [] } } },
      company: { id: f.companyId, groupId: f.groupId }, origin: NO_ORIGIN, caller: carbon, system: () => carbon, pg: () => db, kv: () => redis });
    const invoke = (data: typeof move) => rescheduleLegacyOfficeVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit, ...data });
    const detail = await getServiceVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit });
    expect(detail.error).toBeNull();
    expect(detail.data?.legacyBooking).toMatchObject({ bookingId: move.bookingId, version: move.expectedBookingVersion });
    expect(detail.data?.legacyBooking?.resources.map((resource) => resource.externalId).sort()).toEqual([sourceResource, sourceOtherResource].sort());
    role = 'technician';
    expect((await invoke(move)).error?.status).toBe(403);
    role = authorizer ? 'admin' : 'executive';
    if (authorizer) {
      duplicateHolder = true;
      expect((await invoke(move)).error?.status).toBe(403);
      duplicateHolder = false;
    }
    expect((await invoke({ ...move, expectedBookingVersion: 999 })).error?.status).toBe(409);
    expect((await invoke({ ...move, resourceIds: [sourceResource] })).error?.status).toBe(422);
    expect((await invoke({ ...move, resourceIds: [crypto.randomUUID()] })).error?.status).toBe(422);
    expect((await invoke({ ...move, startsAt: '2027-01-05T09:30:00Z' })).error?.status).toBe(422);
    const noPartial = await sql<{ n: string }>`SELECT count(*)::text AS n FROM "serviceVisitRequest" WHERE "companyId"=${f.companyId} AND "requestType"='reschedule'`.execute(db);
    expect(noPartial.rows[0].n).toBe('0');
    const [first, replayed] = await Promise.all([invoke(move), invoke(move)]);
    expect(first.error).toBeNull();
    expect(replayed).toEqual(first);
    expect((await invoke({ ...move, reason: 'Different' })).error?.status).toBe(409);
    if (!first.data) throw new Error('Office reschedule failed');
    expect(first.data.waits).toBe(!authorizer);
    const assigned = await sql<{ externalId: string }>`SELECT r."externalId"::text FROM "serviceVisitReservationResource" a
      JOIN "serviceVisitReservation" b ON b.id=a."reservationId" AND b."companyId"=a."companyId"
      JOIN "serviceVisitResource" r ON r.id=a."resourceId" AND r."companyId"=a."companyId"
      WHERE b."companyId"=${f.companyId} AND b."externalId"=${first.data.bookingId}::uuid ORDER BY r."externalId"`.execute(db);
    expect(assigned.rows.map((row) => row.externalId)).toEqual([sourceResource, sourceOtherResource].sort());
    const state = () => sql<{ oldStatus: string; newStatus: string; requestStatus: string; approvalId: string | null }>`
      SELECT old.status AS "oldStatus",b.status AS "newStatus",r.status::text AS "requestStatus",r."changeApprovalId" AS "approvalId"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" old ON old.id=r."targetReservationId" AND old."companyId"=r."companyId"
      JOIN "serviceVisitReservation" b ON b."serviceVisitId"=r."resultVisitId" AND b."companyId"=r."companyId"
      WHERE r."companyId"=${f.companyId} AND r."requestType"='reschedule'`.execute(db);
    const current = (await state()).rows[0];
    if (authorizer) {
      expect(current).toMatchObject({ oldStatus: 'rescheduled', newStatus: 'scheduled', requestStatus: 'converted' });
    } else {
      expect(current).toMatchObject({ oldStatus: 'scheduled', newStatus: 'tentative', requestStatus: 'accepted' });
      const pendingDetail = await getServiceVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit });
      expect(pendingDetail.data?.legacyChange.reschedulePending).toBe(true);
      if (!current.approvalId) throw new Error('Approval missing');
      const change = { serviceVisitId: first.data.visitId, decision: 'Rejected' as const, notes: 'Declined' };
      const deniedDetail = await getServiceVisit(staffContext, { serviceVisitId: first.data.visitId });
      expect(deniedDetail.data?.approver).toBe(false);
      expect((await decideServiceVisit(staffContext, change)).error?.status).toBe(403);
      role = 'admin';
      canAuthorize = true;
      const allowedDetail = await getServiceVisit(staffContext, { serviceVisitId: first.data.visitId });
      expect(allowedDetail.data?.approver).toBe(true);
      expect((await decideServiceVisit(staffContext, change)).error).toBeNull();
      expect((await state()).rows[0]).toMatchObject({ oldStatus: 'scheduled', newStatus: 'cancelled', requestStatus: 'rejected' });
      const afterRejection = await getServiceVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit });
      expect(afterRejection.data?.legacyChange.reschedulePending).toBe(false);
    }
  } finally {
    vi.unstubAllGlobals();
    await db.destroy();
    await f.cleanup();
  }
}

databaseTest("office reschedule holds both slots until a decision", () => runOfficeReschedule(false));
databaseTest("the authorized office holder may reschedule without a Carbon rule", () => runOfficeReschedule(true));
