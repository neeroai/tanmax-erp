// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { observeLegacyVisitCoverage, reconcileLegacyVisitReservation } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("reconciles an unambiguous legacy booking without inventing historical resource identity", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const company = crypto.randomUUID();
  const site = crypto.randomUUID();
  const booking = crypto.randomUUID();
  const appointment = crypto.randomUUID();
  const resource = crypto.randomUUID();
  const facility = crypto.randomUUID();
  const visit = `${f.prefix}-visit`;
  const type = `${f.prefix}-type`;
  const location = `${f.prefix}-site`;
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  const sourceResource = { id: resource, empresa_id: null, kind: "person", external_ref: "legacy-name:example",
    display_name: "Historical assignee", active: false, metadata: { capacity_authoritative: false } };
  const sourceFacility = { id: facility, empresa_id: null, kind: "facility", external_ref: null,
    display_name: "Facility", active: true, metadata: {} };
  const snapshot = { id: booking, cita_id: appointment, status: "scheduled", slot: '["2027-01-04 09:00:00+00","2027-01-04 10:00:00+00")',
    timezone: "UTC", hold_expires_at: null, replaces_booking_id: null, successors: [], successorCount: [{ count: 0 }], assignmentCount: [{ count: 3 }], version: 2, created_at: "2026-12-01T00:00:00Z",
    citas: { id: appointment, empresa_id: company, obra_id: site, tipo_code: "servicio", pedido_id: null, cotizacion_id: null,
      title: "Visit", instructions: null, destination: null, required_date: "2027-01-04", location_snapshot: {}, version: 3 },
    cita_asignaciones: [
      { id: crypto.randomUUID(), resource_id: resource, role: "legacy_nonblocking", is_primary: true,
        slot: '["2027-01-04 08:30:00+00","2027-01-04 09:30:00+00")', blocks_capacity: false,
        created_at: "2026-12-01T00:00:00Z", recursos_agendables: sourceResource },
      { id: crypto.randomUUID(), resource_id: resource, role: "observer", is_primary: false,
        slot: '["2027-01-04 09:00:00+00","2027-01-04 10:00:00+00")', blocks_capacity: false,
        created_at: "2026-12-01T00:00:00Z", recursos_agendables: sourceResource },
      { id: crypto.randomUUID(), resource_id: facility, role: "primary", is_primary: false,
        slot: '["2027-01-04 09:00:00+00","2027-01-04 10:00:00+00")', blocks_capacity: true,
        created_at: "2026-12-01T00:00:00Z", recursos_agendables: sourceFacility }
    ] };
  const legacy = (data: unknown) => ({ from() { return { select() { return this; }, eq() { return this; },
    async limit() { return { data: [data], error: null }; } }; } }) as unknown as SupabaseClient;
  const inventory = (rows: unknown[], count = rows.length) => ({ from() { return { select() { return this; },
    eq() { return this; }, in() { return this; }, order() { return this; }, async range(start: number, end: number) {
      return { data: rows.slice(start, end + 1), count, error: null };
    } }; } }) as unknown as SupabaseClient;
  const input = { legacyCompanyId: company, reservationId: booking, visitId: visit, expectedVersion: 2 };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${company}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${location}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId") VALUES (${location}, 'Site', ${f.customerId}, ${`${location}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyLocation" ("companyId", "customerId", "customerLocationId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${location}, ${site}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyType" ("companyId", "visitTypeId", "externalCode", "createdBy") VALUES (${f.companyId}, ${type}, 'servicio', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitSlotConfiguration" ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'UTC', '09:00', '10:00', '10:00', '11:00', '09:00', '11:00', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", "locationId", "verifiedAt", "createdBy")
        VALUES (${f.companyId}, ${facility}::uuid, 'facility', ${f.locationId}, now(), ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "customerLocationId", "visitDate", slot, status, "companyId", "createdBy")
        VALUES (${visit}, ${type}, ${f.customerId}, ${location}, '2027-01-04', 'Morning', 'Pending', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled', "updatedBy" = ${USER} WHERE id = ${visit} AND "companyId" = ${f.companyId} AND status = 'Pending'`.execute(trx);
    });
    expect(await reconcileLegacyVisitReservation({ ...ctx, can: () => false } as ServiceContext, legacy(snapshot), input)).toEqual({ ok: false, reason: "forbidden" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy({ ...snapshot, cita_asignaciones: snapshot.cita_asignaciones.map((a) => ({ ...a, blocks_capacity: true })) }), input)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy({ ...snapshot, status: 'tentative' }), input)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy({ ...snapshot, successors: [{ id: crypto.randomUUID() }], successorCount: [{ count: 1 }] }), input)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy({ ...snapshot, assignmentCount: [{ count: 4 }] }), input)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy(snapshot), { ...input, legacyCompanyId: crypto.randomUUID() })).toEqual({ ok: false, reason: "conflict" });
    expect(await reconcileLegacyVisitReservation(ctx, legacy(snapshot), { ...input, visitId: `${other.prefix}-visit` })).toEqual({ ok: false, reason: "unreconciled" });
    const [first, repeated] = await Promise.all([
      reconcileLegacyVisitReservation(ctx, legacy(snapshot), input), reconcileLegacyVisitReservation(ctx, legacy(snapshot), input)
    ]);
    expect(first.ok).toBe(true);
    expect(repeated).toEqual(first);
    expect(await reconcileLegacyVisitReservation(ctx, legacy({ ...snapshot, version: 3 }), { ...input, expectedVersion: 3 })).toEqual({ ok: false, reason: "conflict" });
    const coverageInput = { legacyCompanyId: company };
    expect(await observeLegacyVisitCoverage(ctx, inventory([snapshot]), coverageInput)).toEqual({
      ok: true, examined: 1, differences: [], observedComplete: true,
      coverageProven: false, reason: 'resource_writers_not_fenced'
    });
    expect(await observeLegacyVisitCoverage(ctx, inventory([snapshot, snapshot]), coverageInput)).toEqual({ ok: false, reason: 'incomplete' });
    expect(await observeLegacyVisitCoverage(ctx, inventory([snapshot], 2), coverageInput)).toEqual({ ok: false, reason: 'incomplete' });
    const missing = { ...snapshot, id: crypto.randomUUID() };
    const incomplete = await observeLegacyVisitCoverage(ctx, inventory([snapshot, missing]), coverageInput);
    expect(incomplete.ok && incomplete.differences).toEqual([{ externalId: missing.id, reason: 'missing' }]);
    const actual = await sql<{ role: string; start: string; active: boolean; verified: boolean; label: string | null }>`
      SELECT a."assignmentRole" AS role, a."startsAt"::text AS start, r.active, r."verifiedAt" IS NOT NULL AS verified,
        r."sourceSnapshot"->>'display_name' AS label FROM "serviceVisitReservationResource" a
      JOIN "serviceVisitResource" r ON r.id = a."resourceId" AND r."companyId" = a."companyId"
      WHERE a."companyId" = ${f.companyId} ORDER BY a."assignmentRole"`.execute(db);
    expect(actual.rows).toHaveLength(3);
    expect(actual.rows.map((r) => [r.role, r.active, r.verified, r.label])).toEqual([
      ['legacy_nonblocking', false, false, 'Historical assignee'], ['observer', false, false, 'Historical assignee'],
      ['primary', true, true, null]
    ]);
    expect(actual.rows[0].start).toContain('08:30:00');
    await sql`UPDATE "serviceVisitReservation" SET version = version + 1
      WHERE "companyId" = ${f.companyId} AND "externalId" = ${booking}::uuid`.execute(db);
    expect(await reconcileLegacyVisitReservation(ctx, legacy(snapshot), input)).toEqual({ ok: false, reason: "conflict" });
    const changed = await observeLegacyVisitCoverage(ctx, inventory([snapshot]), coverageInput);
    expect(changed.ok && changed.differences).toEqual([{ externalId: booking, reason: 'changed' }]);
    await sql`UPDATE "serviceVisitReservation" SET version = version - 1
      WHERE "companyId" = ${f.companyId} AND "externalId" = ${booking}::uuid`.execute(db);
    await sql`DELETE FROM "serviceVisitReservationResource" WHERE "companyId" = ${f.companyId} AND "assignmentRole" = 'observer'`.execute(db);
    expect(await reconcileLegacyVisitReservation(ctx, legacy(snapshot), input)).toEqual({ ok: false, reason: "conflict" });
  } finally {
    await db.destroy();
    await other.cleanup();
    await f.cleanup();
  }
});
