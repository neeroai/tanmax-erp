// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServer } from "node:http";
import { once } from "node:events";
import { createServiceContext, NO_ORIGIN, type ServiceContext } from "@carbon/api/service-fn.server";
import { redis } from "@carbon/kv";
import { createClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect, vi } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { rescheduleCustomerVisit } from "../../app/modules/service/service.server";
import { handleLegacyVisitChangeRequest } from "../../app/utils/legacy-visits-http.server";
import { legacyVisitClient } from "../../app/utils/legacy-visits-client.server";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

const legacyOrigin = vi.hoisted(() => {
  process.env.LEGACY_VISITS_SUPABASE_URL = "https://legacy.synthetic.invalid";
  process.env.LEGACY_VISITS_SUPABASE_SERVICE_ROLE_KEY = "synthetic-key";
  return "https://legacy.synthetic.invalid";
});

databaseTest("the legacy HTTP request reaches the office reschedule through reconciled identity", async () => {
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
  let active = true;
  let canAuthorize = false;
  let duplicateClient = false;
  let duplicateHolder = false;
  const sourceStaff = crypto.randomUUID();
  const source = createServer((request, response) => {
    response.setHeader('content-type', 'application/json');
    const pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/auth/v1/user') {
      if (request.headers.authorization !== 'Bearer synthetic-valid') {
        response.statusCode = 401; response.end(JSON.stringify({ message: 'Invalid token' })); return;
      }
      response.end(JSON.stringify({ id: sourceUser, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' })); return;
    }
    if (pathname === '/rest/v1/clients') {
      response.setHeader('content-range', active ? (duplicateClient ? '0-0/2' : '0-0/1') : '*/0');
      response.end(JSON.stringify(active ? [{ id: sourceClient, empresa_id: sourceCompany, auth_user_id: sourceUser, status: 'active' }] : [])); return;
    }
    if (pathname === '/rest/v1/backoffice_users') {
      response.setHeader('content-range', canAuthorize ? (duplicateHolder ? '0-0/2' : '0-0/1') : '*/0');
      response.end(JSON.stringify(canAuthorize ? [{ id: sourceStaff, auth_user_id: staff, role: 'admin', active: true, puede_autorizar: true }] : [])); return;
    }
    response.statusCode = 404; response.end('{}');
  });
  source.listen(0, '127.0.0.1');
  await once(source, 'listening');
  // The legacy project is outside this process: its address goes to the synthetic source above, and every other request goes through.
  const sourcePort = (source.address() as { port: number }).port;
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== legacyOrigin) return realFetch(input, init);
    const target = `http://127.0.0.1:${sourcePort}${url.pathname}${url.search}`;
    return input instanceof Request ? realFetch(new Request(target, input)) : realFetch(target, init);
  });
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
    const sourceAddress = source.address();
    if (!sourceAddress || typeof sourceAddress === 'string') throw new Error('Synthetic source listener missing');
    const legacy = legacyVisitClient(`http://127.0.0.1:${sourceAddress.port}`, 'synthetic-key');
    if (!legacy) throw new Error('Synthetic source client missing');
    const carbon = createClient('http://127.0.0.1:39871', 'synthetic-key', { auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => { const headers = new Headers(init?.headers); headers.delete('authorization'); headers.delete('apikey');
        return fetch(String(input).replace('/rest/v1/', '/'), { ...init, headers }); } } });
    const dependencies = { legacy, carbon, context: async () => createServiceContext({ actor: { type: 'system', onBehalfOf: USER },
      company: { id: f.companyId, groupId: f.groupId }, origin: NO_ORIGIN, caller: carbon, system: () => carbon, pg: () => db, kv: () => redis }) };
    const booking = await sql<{ externalId: string; version: number }>`SELECT "externalId"::text,version FROM "serviceVisitReservation"
      WHERE id=${link.rows[0].createdBooking} AND "companyId"=${f.companyId}`.execute(db);
    const body = { reason: 'New day', idempotencyKey: `${f.prefix}-http-change-request`, preferredWindows: [
      { startsAt: '2027-01-05T09:00:00Z', endsAt: '2027-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }] };
    const send = (data: unknown, token = 'synthetic-valid') => handleLegacyVisitChangeRequest(new Request('https://example.invalid/change',
      { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(data) }),
      booking.rows[0].externalId, 'reschedule', dependencies);
    expect((await send(body, 'synthetic-invalid')).status).toBe(401);
    duplicateClient = true;
    expect((await send(body)).status).toBe(403);
    duplicateClient = false;
    const submitted = await send(body);
    expect(submitted.status).toBe(201);
    const publicId = (await submitted.json()).data.id;
    expect((await (await send(body)).json()).data.id).toBe(publicId);
    expect((await send({ ...body, reason: 'Different' })).status).toBe(409);
    active = false;
    expect((await send({ ...body, idempotencyKey: 'revoked-request' })).status).toBe(403);
    active = true;
    const requestRow = await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest"
      WHERE "companyId"=${f.companyId} AND "externalRequestId"=${publicId}::uuid`.execute(db);
    const staffContext = createServiceContext({ actor: { type: 'user', role: 'employee', userId: staff,
      permissions: { 'service.visits': { view: [f.companyId], create: [f.companyId], update: [f.companyId], delete: [] } } },
      company: { id: f.companyId, groupId: f.groupId }, origin: NO_ORIGIN, caller: carbon, system: () => carbon, pg: () => db, kv: () => redis });
    const decision = { ...input, requestId: requestRow.rows[0].id, expectedVersion: 0,
      expectedBookingVersion: booking.rows[0].version, requiredDate: '2027-01-05', startsAt: '2027-01-05T09:00:00Z',
      endsAt: '2027-01-05T10:00:00Z', idempotencyKey: 'http-office-reschedule' };
    expect((await rescheduleCustomerVisit(staffContext, decision)).error?.status).toBe(403);
    canAuthorize = true;
    duplicateHolder = true;
    expect((await rescheduleCustomerVisit(staffContext, decision)).error?.status).toBe(403);
    duplicateHolder = false;
    const result = await rescheduleCustomerVisit(staffContext, decision);
    expect(result.error).toBeNull();
    if (!result.data || !accepted.ok) throw new Error('Office reschedule failed');
    expect(result.data.appointmentId).toBe(accepted.id);
    const final = await sql<{ previous: string; replacement: string }>`SELECT old.status AS previous,new.status AS replacement
      FROM "serviceVisitReservation" old JOIN "serviceVisitReservation" new ON new."companyId"=old."companyId"
        AND new.integration=old.integration AND new."replacesExternalId"=old."externalId"
      WHERE old.id=${link.rows[0].createdBooking} AND old."companyId"=${f.companyId}`.execute(db);
    expect(final.rows).toEqual([{ previous: 'rescheduled', replacement: 'scheduled' }]);
  } finally {
    vi.unstubAllGlobals();
    source.close();
    await once(source, 'close');
    await db.destroy();
    await f.cleanup();
  }
});
