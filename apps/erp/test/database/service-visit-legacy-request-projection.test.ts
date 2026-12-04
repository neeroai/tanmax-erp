// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { z } from "zod";
import { createLegacyCustomerVisitRequest, listLegacyCustomerVisitRequests, observeLegacyVisitWorksite, resolveCustomerVisitRequestSite } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("legacy request projection refuses missing identities and tracks observed worksite state", async () => {
  const f = await alwaysPostFixture();
  const staffId = crypto.randomUUID();
  const typeId = `${f.prefix}-visit-type`;
  const siteId = `${f.prefix}-site`;
  const legacySite = crypto.randomUUID();
  const actor = {
    ok: true as const,
    companyId: f.companyId,
    customerId: f.customerId,
    userId: USER,
    legacyCompanyId: crypto.randomUUID(),
    legacyClientId: crypto.randomUUID(),
    legacyUserId: crypto.randomUUID()
  };
  const otherActor = { ...actor, legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
  const ctx = {
    actor: { type: "user", userId: staffId, role: "employee" },
    company: { id: f.companyId }, auditUserId: staffId,
    asSystem: { pg: f.db }, can: () => true
  } as unknown as ServiceContext;
  let sourceStatus = "archived";
  let sourceCompany = actor.legacyCompanyId;
  const source = {
    from(table: string) {
      expect(table).toBe("obras");
      return {
        select() { return this; }, eq() { return this; }, limit() { return this; },
        async abortSignal() {
          return { data: [{ id: legacySite, empresa_id: sourceCompany, name: "Source site",
            address: { street: "Source street", city: "City" }, timezone: "America/Mexico_City",
            resolution_status: sourceStatus, active: sourceStatus === "resolved", updated_at: "2026-12-01T00:00:00Z" }], error: null };
        }
      };
    }
  } as unknown as SupabaseClient;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "user" (id, email) VALUES (${staffId}, ${`${staffId}@projection.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staffId}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${actor.legacyCompanyId}::uuid, ${USER})`.execute(trx);
      for (const identity of [actor, otherActor]) {
        await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
          VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${identity.legacyCompanyId}::uuid, ${identity.legacyUserId}::uuid, ${identity.legacyClientId}::uuid, ${USER})`.execute(trx);
      }
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-address`}, 'Target street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId") VALUES (${siteId}, 'Target', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyLocation" ("companyId", "customerId", "customerLocationId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${siteId}, ${legacySite}::uuid, ${USER})`.execute(trx);
    });
    const request = {
      visitTypeId: typeId, customerLocationId: null,
      locationDraft: { name: "Draft site", address: "Draft street", timezone: "America/Mexico_City" },
      customerContactId: null, salesOrderId: null, quoteId: null, description: "Service",
      preferredWindows: [{ startsAt: "2099-01-05T09:00:00Z", endsAt: "2099-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }],
      sourceRef: null, idempotencyKey: `${f.prefix}-projection-request-1`, context: {}
    };
    const created = await createLegacyCustomerVisitRequest(f.db, actor, request);
    expect(created.ok).toBe(true);
    const mode = { projection: "public-contract" as const };
    expect(await listLegacyCustomerVisitRequests(f.db, actor, mode)).toEqual({ ok: false, reason: "unreconciled" });
    await sql`INSERT INTO "serviceVisitLegacyType" ("companyId", "visitTypeId", "externalCode", "createdBy") VALUES (${f.companyId}, ${typeId}, 'servicio', ${USER})`.execute(f.db);
    const first = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    expect(first.ok).toBe(true);
    if (!first.ok || !("coverageProven" in first)) throw new Error("missing draft projection");
    expect(first.coverageProven).toBe(false);
    expect(first.requests).toHaveLength(1);
    expect(first.requests[0]).toMatchObject({ id: created.ok && created.id, companyId: actor.legacyCompanyId,
      worksiteName: 'Draft site', worksiteAddress: 'Draft street', worksiteResolution: 'unresolved_legacy', type: 'servicio' });
    expect(first.requests[0].worksiteId).toMatch(/^[0-9a-f-]{36}$/);
    expect(z.iso.datetime({ offset: true }).safeParse(first.requests[0].submittedAt).success).toBe(true);
    expect(z.array(z.object({ startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }) }))
      .safeParse(first.requests[0].preferredWindows).success).toBe(true);
    const other = await listLegacyCustomerVisitRequests(f.db, otherActor, mode);
    expect(other).toEqual({ ok: true, requests: [], coverageProven: false });
    const internal = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${f.companyId}`.execute(f.db);
    expect(await resolveCustomerVisitRequestSite(ctx, { requestId: internal.rows[0].id, expectedVersion: 0,
      customerLocationId: siteId, idempotencyKey: 'projection-resolve-1' })).toEqual({ ok: true, requestId: internal.rows[0].id, version: 1 });
    expect(await listLegacyCustomerVisitRequests(f.db, actor, mode)).toEqual({ ok: false, reason: "unreconciled" });
    const observed = await observeLegacyVisitWorksite(ctx, source, { legacyCompanyId: actor.legacyCompanyId, externalId: legacySite });
    expect(observed.ok).toBe(true);
    const archived = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    expect(archived.ok && archived.requests[0]).toMatchObject({ worksiteId: legacySite, worksiteName: 'Source site',
      worksiteAddress: 'Source street, City', worksiteResolution: 'archived', version: 1 });
    sourceStatus = 'resolved';
    expect((await observeLegacyVisitWorksite(ctx, source, { legacyCompanyId: actor.legacyCompanyId, externalId: legacySite })).ok).toBe(true);
    const resolved = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    if (!resolved.ok || !("coverageProven" in resolved)) throw new Error("missing resolved projection");
    expect(resolved.ok && resolved.requests[0].worksiteResolution).toBe('resolved');
    sourceCompany = crypto.randomUUID();
    expect(await observeLegacyVisitWorksite(ctx, source, { legacyCompanyId: actor.legacyCompanyId, externalId: legacySite }))
      .toEqual({ ok: false, reason: 'unreconciled' });
    const retained = await sql<{ resolution: string }>`SELECT "sourceSnapshot"->>'resolutionStatus' AS resolution FROM "serviceVisitLegacyLocation"
      WHERE "companyId"=${f.companyId} AND "externalId"=${legacySite}::uuid`.execute(f.db);
    expect(retained.rows[0].resolution).toBe('resolved');

    const orderId = `${f.prefix}-order`;
    const quoteId = `${f.prefix}-quote`;
    const orderUuid = crypto.randomUUID();
    const quoteUuid = crypto.randomUUID();
    await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
      VALUES (${orderId}, ${orderId}, ${f.customerId}, 'USD', 1, ${f.locationId}, 'Draft', ${f.companyId}, ${USER})`.execute(f.db);
    await sql`INSERT INTO quote (id, "quoteId", "customerId", "companyId", "createdBy") VALUES (${quoteId}, ${quoteId}, ${f.customerId}, ${f.companyId}, ${USER})`.execute(f.db);
    await sql`UPDATE "serviceVisitRequest" SET "salesOrderId"=${orderId}, "quoteId"=${quoteId} WHERE id=${internal.rows[0].id} AND "companyId"=${f.companyId}`.execute(f.db);
    expect(await listLegacyCustomerVisitRequests(f.db, actor, mode)).toEqual({ ok: false, reason: 'unreconciled' });
    await sql`INSERT INTO "serviceVisitLegacyOrder" ("companyId", "customerId", "salesOrderId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${orderId}, ${orderUuid}::uuid, ${USER})`.execute(f.db);
    await sql`INSERT INTO "serviceVisitLegacyQuote" ("companyId", "customerId", "quoteId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${quoteId}, ${quoteUuid}::uuid, ${USER})`.execute(f.db);
    const linked = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    expect(linked.ok && linked.requests[0]).toMatchObject({ orderId: orderUuid, quoteId: quoteUuid });

    const visitId = `${f.prefix}-visit`;
    const appointmentUuid = crypto.randomUUID();
    const bookingId = `${f.prefix}-booking`;
    const bookingUuid = crypto.randomUUID();
    await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "customerLocationId", "visitDate", slot, "companyId", "createdBy")
      VALUES (${visitId}, ${typeId}, ${f.customerId}, ${siteId}, '2099-01-05', 'Morning', ${f.companyId}, ${USER})`.execute(f.db);
    await sql`UPDATE "serviceVisitRequest" SET "resultVisitId"=${visitId}, status='converted' WHERE id=${internal.rows[0].id} AND "companyId"=${f.companyId}`.execute(f.db);
    expect(await listLegacyCustomerVisitRequests(f.db, actor, mode)).toEqual({ ok: false, reason: 'unreconciled' });
    await sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId", "serviceVisitId", "externalId", "createdBy") VALUES (${f.companyId}, ${visitId}, ${appointmentUuid}::uuid, ${USER})`.execute(f.db);
    const converted = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    if (!converted.ok || !("coverageProven" in converted)) throw new Error("missing converted projection");
    expect(converted.ok && converted.requests[0].citaId).toBe(appointmentUuid);
    await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy")
      VALUES (${bookingId}, ${f.companyId}, ${visitId}, 'other', ${bookingUuid}::uuid, 'scheduled', '2099-01-05T09:00:00Z', '2099-01-05T10:00:00Z', 'UTC', ${USER})`.execute(f.db);
    await sql`UPDATE "serviceVisitRequest" SET "requestType"='reschedule', "targetReservationId"=${bookingId}, status='submitted'
      WHERE id=${internal.rows[0].id} AND "companyId"=${f.companyId}`.execute(f.db);
    expect(await listLegacyCustomerVisitRequests(f.db, actor, mode)).toEqual({ ok: false, reason: 'unreconciled' });
    await sql`UPDATE "serviceVisitReservation" SET integration='legacy-citas' WHERE id=${bookingId} AND "companyId"=${f.companyId}`.execute(f.db);
    const changed = await listLegacyCustomerVisitRequests(f.db, actor, mode);
    expect(changed.ok && changed.requests[0]).toMatchObject({ bookingId: bookingUuid, bookingVersion: 0, citaId: appointmentUuid, requestKind: 'reschedule' });
  } finally {
    await f.cleanup();
    await f.db.destroy();
  }
});
