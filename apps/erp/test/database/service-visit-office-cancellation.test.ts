// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext, NO_ORIGIN, type ServiceContext } from "@carbon/api/service-fn.server";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { redis } from "@carbon/kv";
import { sql } from "kysely";
import { expect, vi } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { approveCustomerVisitCancellation, cancelServiceVisit, rescheduleServiceVisit, updateServiceVisit } from "../../app/modules/service/service.server";
import { requestOfficeCancellation } from "../../app/modules/service/service.service";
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

databaseTest("office cancellation keeps the appointment until a decision and handles retries", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const sourceCompany = crypto.randomUUID();
  const sourceUser = crypto.randomUUID();
  const sourceClient = crypto.randomUUID();
  const sourceResource = crypto.randomUUID();
  const sourceStaff = crypto.randomUUID();
  const foreignKey = `${f.prefix}-foreign-office-key`;
  const typeId = `${f.prefix}-type`;
  const siteId = `${f.prefix}-site`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: sourceCompany, legacyClientId: sourceClient, legacyUserId: sourceUser };
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  let role = 'executive';
  let canAuthorize = false;
  stubLegacyStaff(() => [{ id: sourceStaff, auth_user_id: staff, role, active: true, puede_autorizar: canAuthorize }]);
  const legacy = legacyVisitClient(legacyOrigin, "synthetic-key") as SupabaseClient;
  try {
    const otherType = `${other.prefix}-type`;
    const otherRequest = `${other.prefix}-request`;
    await seed(other, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${otherType},'Service','Service',${other.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id,"companyId","customerId","visitTypeId",source,"requesterType","requesterId",description,"idempotencyKey","requestPayload","createdBy")
        VALUES (${otherRequest},${other.companyId},${other.customerId},${otherType},'backoffice','backoffice','synthetic','Other request',${foreignKey},'{}'::jsonb,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
        VALUES (${other.companyId},${otherRequest},'employee','synthetic','office_reschedule_submit',${foreignKey},'{}'::jsonb,'{"id":"private"}'::jsonb,${USER})`.execute(trx);
    });
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@booking.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-employee`},'Employee',${f.companyId})`.execute(trx);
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
    const booking = await sql<{ externalId: string }>`SELECT "externalId"::text FROM "serviceVisitReservation"
      WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const inputCancel = { bookingId: booking.rows[0].externalId, reason: 'Customer called', idempotencyKey: `${f.prefix}-office-cancel-test` };
    expect(await requestOfficeCancellation(ctx, legacy, { ...inputCancel, idempotencyKey: foreignKey })).toEqual({ ok: false, reason: 'conflict' });
    const carbon = createClient('http://127.0.0.1:39871', 'synthetic-key', { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => { const headers = new Headers(init?.headers); headers.delete('authorization'); headers.delete('apikey');
        return fetch(String(input).replace('/rest/v1/', '/'), { ...init, headers }); } } });
    const staffContext = createServiceContext({ actor: { type: 'user', role: 'employee', userId: staff,
      permissions: { 'service.visits': { view: [f.companyId], create: [f.companyId], update: [f.companyId], delete: [] } } },
      company: { id: f.companyId, groupId: f.groupId }, origin: NO_ORIGIN, caller: carbon, system: () => carbon, pg: () => db, kv: () => redis });
    const cancellation = { serviceVisitId: link.rows[0].requestVisit, reason: inputCancel.reason, idempotencyKey: inputCancel.idempotencyKey };
    expect((await rescheduleServiceVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit, visitDate: '2027-01-05', slot: 'Morning', reason: 'Move' })).error?.status).toBe(422);
    expect((await updateServiceVisit(staffContext, { serviceVisitId: link.rows[0].requestVisit, crewId: null })).error?.status).toBe(422);
    role = 'technician';
    expect((await cancelServiceVisit(staffContext, cancellation)).error?.status).toBe(403);
    role = 'executive';
    const [first, replayed] = await Promise.all([cancelServiceVisit(staffContext, cancellation), cancelServiceVisit(staffContext, cancellation)]);
    expect(first.error).toBeNull();
    expect(first.data).toEqual({ serviceVisitId: link.rows[0].requestVisit, waits: true });
    expect(replayed).toEqual(first);
    expect(await requestOfficeCancellation(ctx, legacy, { ...inputCancel, reason: 'Different' })).toEqual({ ok: false, reason: 'conflict' });
    expect(await requestOfficeCancellation(ctx, legacy, { ...inputCancel, idempotencyKey: 'office-cancel-rival' })).toEqual({ ok: false, reason: 'conflict' });
    const states = await sql<{ status: string; requestStatus: string; requesterType: string }>`SELECT b.status, r.status::text AS "requestStatus", r."requesterType"
      FROM "serviceVisitReservation" b JOIN "serviceVisitRequest" r ON r."targetReservationId"=b.id AND r."companyId"=b."companyId"
      WHERE b.id=${link.rows[0].createdBooking} AND r."requestType"='cancellation'`.execute(db);
    expect(states.rows).toEqual([{ status: 'scheduled', requestStatus: 'submitted', requesterType: 'backoffice' }]);
    const pending = await sql<{ requestId: string; bookingVersion: number }>`SELECT r.id AS "requestId", b.version AS "bookingVersion"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
      WHERE b.id=${link.rows[0].createdBooking} AND r."requestType"='cancellation'`.execute(db);
    const decision = { requestId: pending.rows[0].requestId, expectedVersion: 0, expectedBookingVersion: pending.rows[0].bookingVersion,
      reason: null, idempotencyKey: 'office-cancel-decision' };
    expect((await approveCustomerVisitCancellation(staffContext, decision)).error?.status).toBe(403);
    role = 'admin';
    canAuthorize = true;
    expect((await approveCustomerVisitCancellation(staffContext, decision)).error).toBeNull();
    const final = await sql<{ status: string; requestStatus: string }>`SELECT b.status, r.status::text AS "requestStatus"
      FROM "serviceVisitReservation" b JOIN "serviceVisitRequest" r ON r."targetReservationId"=b.id AND r."companyId"=b."companyId"
      WHERE r.id=${pending.rows[0].requestId}`.execute(db);
    expect(final.rows).toEqual([{ status: 'cancelled', requestStatus: 'converted' }]);
    expect((await cancelServiceVisit(staffContext, cancellation)).data).toEqual(first.data);
    expect((await cancelServiceVisit(staffContext, { ...cancellation, reason: 'Changed' })).error?.status).toBe(409);
  } finally {
    vi.unstubAllGlobals();
    await db.destroy();
    await f.cleanup();
    await other.cleanup();
  }
});
