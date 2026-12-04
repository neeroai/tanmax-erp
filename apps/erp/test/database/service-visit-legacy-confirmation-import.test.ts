// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { reconcileLegacyVisitConfirmation } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("imports only the matching historical confirmation without asserting coverage", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const company = crypto.randomUUID();
  const booking = crypto.randomUUID();
  const appointment = crypto.randomUUID();
  const confirmation = crypto.randomUUID();
  const actor = crypto.randomUUID();
  const visit = `${f.prefix}-confirmation-visit`;
  const type = `${f.prefix}-confirmation-type`;
  const reservation = `${f.prefix}-confirmation-booking`;
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  const source = { id: confirmation, booking_id: booking, party_kind: "customer", party_ref: actor,
    status: "declined", reason: "Another day", version: 3, responded_at: "2026-11-01T12:00:00Z",
    created_at: "2026-10-01T12:00:00Z", updated_at: "2026-11-01T12:00:00Z",
    cita_reservas: { id: booking, cita_id: appointment, citas: { id: appointment, empresa_id: company } } };
  const legacy = (row: unknown) => ({ from() { return { select() { return this; }, eq() { return this; },
    async limit() { return { data: [row], error: null }; } }; } }) as unknown as SupabaseClient;
  const input = { confirmationId: confirmation, legacyCompanyId: company, expectedVersion: 3 };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${company}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy") VALUES (${visit}, ${type}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId", "serviceVisitId", "externalId", "createdBy") VALUES (${f.companyId}, ${visit}, ${appointment}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", "createdBy") VALUES (${reservation}, ${f.companyId}, ${visit}, 'legacy-citas', ${booking}::uuid, ${USER})`.execute(trx);
    });
    expect(await reconcileLegacyVisitConfirmation({ ...ctx, can: () => false } as ServiceContext, legacy(source), input)).toEqual({ ok: false, reason: "forbidden" });
    expect(await reconcileLegacyVisitConfirmation(ctx, legacy(source), { ...input, legacyCompanyId: crypto.randomUUID() })).toEqual({ ok: false, reason: "conflict" });
    expect(await reconcileLegacyVisitConfirmation(ctx, legacy({ ...source, booking_id: crypto.randomUUID() }), input)).toEqual({ ok: false, reason: "conflict" });
    const [first, replay] = await Promise.all([
      reconcileLegacyVisitConfirmation(ctx, legacy(source), input),
      reconcileLegacyVisitConfirmation(ctx, legacy(source), input)
    ]);
    expect(first).toEqual({ ok: true, coverageProven: false });
    expect(replay).toEqual(first);
    expect(await reconcileLegacyVisitConfirmation(ctx, legacy({ ...source, reason: "Changed" }), input)).toEqual({ ok: false, reason: "conflict" });
    const duplicateActorId = crypto.randomUUID();
    expect(await reconcileLegacyVisitConfirmation(ctx, legacy({ ...source, id: duplicateActorId }), { ...input, confirmationId: duplicateActorId })).toEqual({ ok: false, reason: "conflict" });
    const rows = await sql<{ partyRef: string; status: string; reason: string; version: number }>`SELECT "partyRef", status, reason, version FROM "serviceVisitLegacyConfirmation" WHERE "companyId" = ${f.companyId}`.execute(db);
    expect(rows.rows).toEqual([{ partyRef: actor, status: "declined", reason: "Another day", version: 3 }]);
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
