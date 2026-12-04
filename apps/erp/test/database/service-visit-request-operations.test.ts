// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import { claimsFor } from "@carbon/database/access";
import { sql } from "kysely";
import { expect } from "vitest";
import { getCustomerVisitRequest, getCustomerVisitRequestLocations, getCustomerVisitRequestOptions, getCustomerVisitRequests, triageCustomerVisitRequest, convertCustomerVisitRequest } from "../../app/modules/service/service.server";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("request operations enforce the entry gate, membership, tenant and fresh claims", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const type = `${f.prefix}-type`;
  const request = `${f.prefix}-request`;
  const resource = crypto.randomUUID();
  const makeContext = async (companyId: string) => {
    const row = await sql<{ claims: unknown }>`SELECT public.get_claims(${staff}, ${companyId}) AS claims`.execute(db);
    const claims = claimsFor(row.rows[0].claims, companyId);
    return createServiceContext({
      actor: { type: 'user', userId: staff, role: claims.role, permissions: claims.permissions },
      company: { id: companyId, groupId: f.groupId }, caller: {} as never,
      system: () => ({}) as never, pg: () => db, kv: () => ({}) as never
    });
  };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-employee-type`}, 'Type', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES (${staff}, ${f.companyId}, ${`${f.prefix}-employee-type`}, true)`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO permission ("companyId", "userId", module, page, level, "createdBy") VALUES (${f.companyId}, ${staff}, 'Service', 'service.visits', 'View', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description,
        "idempotencyKey", "requestPayload", "createdBy") VALUES (${request}, ${f.companyId}, ${f.customerId}, ${type}, 'customer', 'customer',
        'external-user', 'Service', 'request-key', '{}'::jsonb, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description,
        "idempotencyKey", "requestPayload", "createdAt", "createdBy") VALUES (${`${request}-older`}, ${f.companyId}, ${f.customerId}, ${type},
        'customer', 'customer', 'external-user', 'Older', 'older-key', '{}'::jsonb, '2026-01-01T00:00:00Z', ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${f.prefix}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${`${f.prefix}-site`}, 'Site', ${f.customerId}, ${`${f.prefix}-address`}, ${f.companyId})`.execute(trx);
      await sql`UPDATE "serviceVisitRequest" SET "customerLocationId" = ${`${f.prefix}-site`}
        WHERE id = ${request} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${resource}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", active, "createdBy")
        VALUES (${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', false, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequestWindow" ("companyId", "requestId", rank, "startsAt", "endsAt", timezone, "createdBy")
        VALUES (${f.companyId}, ${request}, 1, '2099-01-05T09:00:00Z', '2099-01-05T10:00:00Z', 'UTC', ${USER})`.execute(trx);
    });
    const view = await makeContext(f.companyId);
    const listed = await getCustomerVisitRequests(view, { limit: 1 });
    expect(listed.error).toBeNull();
    expect(listed.data?.rows).toHaveLength(1);
    expect(listed.data?.rows[0]).toMatchObject({ id: request, customerId: f.customerId, status: 'submitted', version: 0,
      windows: [{ rank: 1, timezone: 'UTC' }] });
    const detail = await getCustomerVisitRequest(view, { requestId: request });
    expect(detail.data).toMatchObject({ id: request, version: 0, customerLocationName: 'Site', windows: [{ rank: 1 }] });
    expect((await getCustomerVisitRequest(view, { requestId: `${other.prefix}-request` })).error?.category).toBe('notFound');
    const locations = await getCustomerVisitRequestLocations(view, { requestId: request });
    expect(locations.data?.locations).toMatchObject([{ id: `${f.prefix}-site`, name: 'Site', addressLine1: 'Street' }]);
    expect((await getCustomerVisitRequestLocations(view, { requestId: `${other.prefix}-request` })).error?.category).toBe('notFound');
    const options = await getCustomerVisitRequestOptions(view, {});
    expect(options.data?.configuration).toMatchObject({ timezone: 'UTC', morningStart: '09:00:00', morningEnd: '10:00:00' });
    expect(options.data?.resources).toMatchObject([{ externalId: resource, resourceType: 'facility', crewIds: [] }]);
    expect(options.data?.nextCursor).toBeNull();
    expect(listed.data?.hasMore).toBe(true);
    expect(listed.data?.count).toBe(2);
    expect(listed.data?.nextCursor).toBeTruthy();
    await sql`INSERT INTO "serviceVisitRequest" (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description,
      "idempotencyKey", "requestPayload", "createdBy") VALUES (${`${request}-newer`}, ${f.companyId}, ${f.customerId}, ${type},
      'customer', 'customer', 'external-user', 'Newer', 'newer-key', '{}'::jsonb, ${USER})`.execute(db);
    const next = await getCustomerVisitRequests(view, { limit: 1, after: listed.data!.nextCursor });
    expect(next.data?.rows.map((row) => row.id)).toEqual([`${request}-older`]);
    expect(next.data?.nextCursor).toBeNull();
    expect(next.data?.count).toBeNull();
    expect((await getCustomerVisitRequests(view, { after: 'invalid' })).error?.category).toBe('validation');
    expect((await triageCustomerVisitRequest(view, { requestId: request, expectedVersion: 0, to: 'under_review', reason: null, idempotencyKey: 'triage-key' })).error?.category).toBe('forbidden');
    const convert = { requestId: request, expectedVersion: 0, requiredDate: '2099-01-05', startsAt: '2099-01-05T09:00:00Z',
      endsAt: '2099-01-05T10:00:00Z', holdExpiresAt: '2099-01-06T00:00:00Z', timezone: 'UTC', resourceIds: [crypto.randomUUID()],
      crewId: null, orderId: null, quoteId: null, title: 'Service', instructions: null, destination: null, idempotencyKey: 'convert-key' };
    expect((await convertCustomerVisitRequest(view, convert)).error?.category).toBe('forbidden');
    expect((await getCustomerVisitRequests(await makeContext(other.companyId), {})).error?.category).toBe('forbidden');
    await sql`UPDATE permission SET level = 'Edit' WHERE "companyId" = ${f.companyId} AND "userId" = ${staff} AND page = 'service.visits'`.execute(db);
    const edit = await makeContext(f.companyId);
    const result = await triageCustomerVisitRequest(edit, { requestId: request, expectedVersion: 0, to: 'under_review', reason: null, idempotencyKey: 'triage-key' });
    expect(result.error).toBeNull();
    expect(result.data).toMatchObject({ requestId: request, status: 'under_review', version: 1 });
    await sql`DELETE FROM permission WHERE "companyId" = ${f.companyId} AND "userId" = ${staff} AND page = 'service.visits'`.execute(db);
    const revoked = await makeContext(f.companyId);
    expect((await getCustomerVisitRequests(revoked, {})).error?.category).toBe('forbidden');
    expect((await triageCustomerVisitRequest(revoked, { requestId: request, expectedVersion: 1, to: 'rejected', reason: 'Reason', idempotencyKey: 'rejection-key' })).error?.category).toBe('forbidden');
  } finally {
    await db.destroy();
    await other.cleanup();
    await f.cleanup();
  }
});
