// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { sql } from "kysely";
import { expect } from "vitest";
import { acceptCustomerVisitRequest, createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("accepting a request commits its visit, identities and resources once", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staffId = crypto.randomUUID();
  const sourceCompany = crypto.randomUUID();
  const sourceUser = crypto.randomUUID();
  const sourceClient = crypto.randomUUID();
  const sourceResource = crypto.randomUUID();
  const typeId = `${f.prefix}-type`;
  const siteId = `${f.prefix}-site`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: sourceCompany, legacyClientId: sourceClient, legacyUserId: sourceUser };
  const ctx = { actor: { type: "user", userId: staffId, role: "employee" }, company: { id: f.companyId },
    auditUserId: staffId, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staffId}, ${`${staffId}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staffId}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${sourceCompany}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${sourceCompany}::uuid, ${sourceUser}::uuid, ${sourceClient}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${siteId}, 'Site', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${sourceResource}::uuid, 'facility', ${f.locationId}, NULL, ${USER})`.execute(trx);
    });
    const created = await createLegacyCustomerVisitRequest(db, actor, {
      visitTypeId: typeId, customerLocationId: siteId, locationDraft: null, customerContactId: null,
      salesOrderId: null, quoteId: null, description: 'Service', sourceRef: null, idempotencyKey: `${f.prefix}-submit-key`, context: {},
      preferredWindows: [{ startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', timezone: 'UTC', rank: 1 }]
    });
    expect(created.ok).toBe(true);
    const request = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}`.execute(db);
    const input = { requestId: request.rows[0].id, expectedVersion: 0, requiredDate: '2027-01-04',
      startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', holdExpiresAt: '2099-01-01T00:00:00Z', timezone: 'UTC',
      resourceIds: [sourceResource], crewId: null, orderId: null, quoteId: null, title: 'Service', instructions: null, destination: null, idempotencyKey: 'accept-key' };
    expect(await acceptCustomerVisitRequest(ctx, { ...input, endsAt: '2027-01-04T10:01:00Z' }))
      .toEqual({ ok: false, reason: 'validation' });
    expect(await acceptCustomerVisitRequest(ctx, input)).toEqual({ ok: false, reason: 'validation' });
    await sql`UPDATE "serviceVisitResource" SET "verifiedAt" = now()
      WHERE "companyId" = ${f.companyId} AND "externalId" = ${sourceResource}::uuid`.execute(db);
    await expect(sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
      VALUES (${f.companyId}, ${crypto.randomUUID()}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(db))
      .rejects.toMatchObject({ code: '23505' });
    const otherVisit = `${f.prefix}-other-visit`;
    const otherBooking = `${f.prefix}-other-booking`;
    await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${otherVisit}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
      VALUES (${otherBooking}, ${f.companyId}, ${otherVisit}, 'legacy-citas', ${crypto.randomUUID()}::uuid,
        'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "startsAt", "endsAt", "createdBy")
      SELECT ${f.companyId}, ${otherBooking}, id, '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', ${USER}
      FROM "serviceVisitResource" WHERE "companyId" = ${f.companyId} AND "externalId" = ${sourceResource}::uuid`.execute(db);
    await expect(acceptCustomerVisitRequest(ctx, input)).rejects.toMatchObject({ code: '23P01' });
    const rolledBack = await sql<{ status: string; version: number }>`SELECT status, version FROM "serviceVisitRequest"
      WHERE id = ${input.requestId} AND "companyId" = ${f.companyId}`.execute(db);
    expect(rolledBack.rows[0]).toEqual({ status: 'submitted', version: 0 });
    await sql`UPDATE "serviceVisit" SET status = 'Cancelled', reason = 'Cancelled', "updatedBy" = ${USER}
      WHERE "companyId" = ${f.companyId} AND id = ${otherVisit}`.execute(db);
    const [first, repeated] = await Promise.all([acceptCustomerVisitRequest(ctx, input), acceptCustomerVisitRequest(ctx, input)]);
    expect(first.ok).toBe(true);
    expect(first.ok && first.waits).toBe(false);
    expect(repeated).toEqual(first);
    expect(await acceptCustomerVisitRequest(ctx, { ...input, title: 'Changed' })).toEqual({ ok: false, reason: 'conflict' });
    const state = await sql<{ visit: string; request: string; version: number; booking: string; resources: string; notices: string }>`
      SELECT v.status AS visit, q.status AS request, q.version, r.status AS booking,
        (SELECT count(*) FROM "serviceVisitReservationResource" x WHERE x."companyId" = q."companyId" AND x."reservationId" = r.id) AS resources,
        (SELECT count(*) FROM "serviceVisitRequestDelivery" d WHERE d."companyId" = q."companyId") AS notices
      FROM "serviceVisitRequest" q JOIN "serviceVisit" v ON v.id = q."resultVisitId" AND v."companyId" = q."companyId"
      JOIN "serviceVisitReservation" r ON r."serviceVisitId" = v.id AND r."companyId" = v."companyId"
      WHERE q.id = ${input.requestId} AND q."companyId" = ${f.companyId}`.execute(db);
    expect(state.rows[0]).toEqual({ visit: 'Scheduled', request: 'converted', version: 1, booking: 'scheduled', resources: '1', notices: '3' });
    const stored = await sql<{ snapshot: { title: string; requiredDate: string } }>`SELECT a."legacySnapshot" AS snapshot
      FROM "serviceVisitLegacyAppointment" a JOIN "serviceVisitRequest" q ON q."resultVisitId" = a."serviceVisitId" AND q."companyId" = a."companyId"
      WHERE q.id = ${input.requestId} AND q."companyId" = ${f.companyId}`.execute(db);
    expect(stored.rows[0].snapshot).toMatchObject({ title: 'Service', requiredDate: '2027-01-04' });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});

databaseTest("SAE and approval guard one request while retaining its personnel and equipment", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const legacyCompany = crypto.randomUUID();
  const legacyUser = crypto.randomUUID();
  const legacyClient = crypto.randomUUID();
  const person = crypto.randomUUID();
  const equipment = crypto.randomUUID();
  const typeId = `${f.prefix}-install`;
  const siteId = `${f.prefix}-site`;
  const orderId = `${f.prefix}-order`;
  const crewId = `${f.prefix}-crew`;
  const groupId = `${f.prefix}-crew-group`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: legacyCompany, legacyClientId: legacyClient, legacyUserId: legacyUser };
  const ctx = { actor: { type: 'user', userId: staff, role: 'employee' }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-employee-type`}, 'Type', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES (${USER}, ${f.companyId}, ${`${f.prefix}-employee-type`}, true)`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${legacyCompany}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${legacyCompany}::uuid, ${legacyUser}::uuid, ${legacyClient}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Installation', 'Installation', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId") VALUES (${siteId}, 'Site', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${orderId}, 'ORDER-1', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "group" (id, name, "companyId") VALUES (${groupId}, 'Crew', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO membership ("groupId", "memberUserId") VALUES (${groupId}, ${USER})`.execute(trx);
      await sql`INSERT INTO crew (id, name, "groupId", "companyId", "createdBy") VALUES (${crewId}, 'Crew', ${groupId}, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "employeeId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${person}::uuid, 'person', ${USER}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "fixedAssetClass" (id, name, "assetAccountId", "accumulatedDepreciationAccountId",
        "depreciationExpenseAccountId", "writeOffAccountId", "writeDownAccountId", "lossOnDisposalAccountId", "gainOnDisposalAccountId", "companyId", "createdBy")
        VALUES (${`${f.prefix}-asset-class`}, ${`${f.prefix}-asset-class`}, ${f.account('filler')}, ${f.account('filler')},
          ${f.account('filler')}, ${f.account('filler')}, ${f.account('filler')}, ${f.account('filler')}, ${f.account('filler')}, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "fixedAsset" (id, "fixedAssetId", name, "fixedAssetClassId", "locationId", status, "companyId", "createdBy")
        VALUES (${`${f.prefix}-equipment`}, ${`${f.prefix}-equipment`}, ${`${f.prefix}-equipment`}, ${`${f.prefix}-asset-class`}, ${f.locationId}, 'Active', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "fixedAssetId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${equipment}::uuid, 'equipment', ${`${f.prefix}-equipment`}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId", "companyId", "createdBy")
        VALUES ('serviceVisit', true, ${USER}, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata)
        VALUES ('sae', ${f.companyId}, true, '{}'::json)`.execute(trx);
    });
    const submitted = await createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: siteId,
      locationDraft: null, customerContactId: null, salesOrderId: orderId, quoteId: null, description: 'Installation',
      sourceRef: null, idempotencyKey: `${f.prefix}-submit-install`, context: {},
      preferredWindows: [{ startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    if (!submitted.ok) throw new Error('Could not create the fixture request');
    const request = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}`.execute(db);
    const input = { requestId: request.rows[0].id, expectedVersion: 0, requiredDate: '2027-01-04',
      startsAt: '2027-01-04T09:00:00Z', endsAt: '2027-01-04T10:00:00Z', holdExpiresAt: '2099-01-01T00:00:00Z', timezone: 'UTC',
      resourceIds: [person, equipment], crewId, orderId, quoteId: null, title: 'Installation', instructions: null, destination: null, idempotencyKey: 'accept-install' };
    await expect(acceptCustomerVisitRequest(ctx, input)).rejects.toThrow(/VISIT_SAE_UNKNOWN/);
    expect((await sql<{ status: string; version: number }>`SELECT status, version FROM "serviceVisitRequest"
      WHERE id = ${input.requestId} AND "companyId" = ${f.companyId}`.execute(db)).rows[0]).toEqual({ status: 'submitted', version: 0 });
    const missingRequest = crypto.randomUUID();
    await db.transaction().execute(async (trx) => {
      await sql`INSERT INTO "serviceSaeSnapshot" ("companyId", "capturedAt", complete) VALUES (${f.companyId}, now(), true)`.execute(trx);
      await sql`INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio, "orderType", "productionComplete", cancelled, "openRequestIds", "capturedAt")
        VALUES (${f.companyId}, ${orderId}, 'SAE-1', 'unico', true, false, ARRAY[${submitted.id}::uuid, ${missingRequest}::uuid], now())`.execute(trx);
    });
    await expect(acceptCustomerVisitRequest(ctx, input)).rejects.toThrow(/VISIT_SAE_UNKNOWN/);
    await sql`UPDATE "serviceSaeOrderMapping" SET "openRequestIds" = ARRAY[${submitted.id}::uuid]
      WHERE "companyId" = ${f.companyId} AND "salesOrderId" = ${orderId}`.execute(db);
    const accepted = await acceptCustomerVisitRequest(ctx, input);
    expect(accepted.ok && accepted.waits).toBe(true);
    expect(await acceptCustomerVisitRequest(ctx, input)).toEqual(accepted);
    expect(await acceptCustomerVisitRequest(ctx, { ...input, title: 'Different' })).toEqual({ ok: false, reason: 'conflict' });
    const state = await sql<{ visit: string; booking: string; approval: string; resources: string; primary: string; version: number }>`
      SELECT v.status AS visit, b.status AS booking, a.status AS approval, q.version,
        (SELECT count(*) FROM "serviceVisitReservationResource" x WHERE x."companyId" = b."companyId" AND x."reservationId" = b.id) AS resources,
        (SELECT count(*) FROM "serviceVisitReservationResource" x WHERE x."companyId" = b."companyId" AND x."reservationId" = b.id AND x."isPrimary") AS primary
      FROM "serviceVisitRequest" q JOIN "serviceVisit" v ON v.id = q."resultVisitId" AND v."companyId" = q."companyId"
      JOIN "serviceVisitReservation" b ON b."serviceVisitId" = v.id AND b."companyId" = v."companyId"
      JOIN "approvalRequest" a ON a."documentId" = v.id AND a."companyId" = v."companyId" AND a."documentType" = 'serviceVisit'
      WHERE q.id = ${input.requestId} AND q."companyId" = ${f.companyId}`.execute(db);
    expect(state.rows[0]).toEqual({ visit: 'Pending', booking: 'tentative', approval: 'Pending', version: 1, resources: '2', primary: '1' });
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
