// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { readLegacyCustomerVisitConfirmation, respondLegacyCustomerVisitConfirmation } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("customer confirmation checks identity and commits receipt and delivery once", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const company = crypto.randomUUID();
  const legacyUser = crypto.randomUUID();
  const legacyClient = crypto.randomUUID();
  const booking = crypto.randomUUID();
  const reservation = `${f.prefix}-booking`;
  const visit = `${f.prefix}-visit`;
  const type = `${f.prefix}-type`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: company, legacyUserId: legacyUser, legacyClientId: legacyClient };
  const input = { bookingId: booking, response: "accepted" as const, expectedVersion: 0,
    reason: null, idempotencyKey: "confirmation-first" };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${company}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${company}::uuid, ${legacyUser}::uuid, ${legacyClient}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy") VALUES (${visit}, ${type}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitReservation" (id, "companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "createdBy") VALUES (${reservation}, ${f.companyId}, ${visit}, 'legacy-citas', ${booking}::uuid, 'scheduled', '2027-01-04T09:00:00Z', '2027-01-04T10:00:00Z', 'UTC', ${USER})`.execute(trx);
    });
    expect(await respondLegacyCustomerVisitConfirmation(db, actor, input)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await readLegacyCustomerVisitConfirmation(db, actor, booking)).toEqual({ ok: false, reason: "unreconciled" });
    expect(await respondLegacyCustomerVisitConfirmation(db, { ...actor, legacyClientId: crypto.randomUUID() }, input)).toEqual({ ok: false, reason: "forbidden" });
    await sql`INSERT INTO "serviceVisitLegacyConfirmation" ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, version, "sourceCreatedAt", "sourceUpdatedAt", "createdBy") VALUES (${f.companyId}, ${reservation}, ${crypto.randomUUID()}::uuid, 'customer', ${legacyClient}, 'pending', 0, now(), now(), ${USER})`.execute(db);
    const [first, replay] = await Promise.all([
      respondLegacyCustomerVisitConfirmation(db, actor, input),
      respondLegacyCustomerVisitConfirmation(db, actor, input)
    ]);
    expect(first).toEqual({ ok: true, version: 1 });
    expect(replay).toEqual(first);
    expect(await readLegacyCustomerVisitConfirmation(db, actor, booking)).toMatchObject({ ok: true, confirmation: { status: "accepted", reason: null, version: 1 } });
    expect(await readLegacyCustomerVisitConfirmation(db, { ...actor, legacyClientId: crypto.randomUUID() }, booking)).toEqual({ ok: false, reason: "forbidden" });
    expect(await respondLegacyCustomerVisitConfirmation(db, actor, { ...input, response: "declined", reason: "Changed" })).toEqual({ ok: false, reason: "conflict" });
    expect(await respondLegacyCustomerVisitConfirmation(db, actor, { ...input, idempotencyKey: "confirmation-stale" })).toEqual({ ok: false, reason: "conflict" });
    expect(await respondLegacyCustomerVisitConfirmation(db, actor, { ...input, response: "declined", reason: null, idempotencyKey: "confirmation-invalid" })).toEqual({ ok: false, reason: "validation" });
    const actual = await sql<{ status: string; version: number; commands: string; deliveries: string }>`SELECT c.status, c.version,
      (SELECT count(*)::text FROM "serviceVisitConfirmationCommand" WHERE "companyId" = ${f.companyId}) AS commands,
      (SELECT count(*)::text FROM "serviceVisitConfirmationDelivery" WHERE "companyId" = ${f.companyId} AND status = 'pending') AS deliveries
      FROM "serviceVisitLegacyConfirmation" c WHERE c."companyId" = ${f.companyId}`.execute(db);
    expect(actual.rows).toEqual([{ status: "accepted", version: 1, commands: "1", deliveries: "1" }]);
    await sql`UPDATE "customerAccount" SET active = false WHERE id = ${USER} AND "companyId" = ${f.companyId}`.execute(db);
    expect(await respondLegacyCustomerVisitConfirmation(db, actor, input)).toEqual({ ok: false, reason: "forbidden" });
  } finally { await db.destroy(); await f.cleanup(); }
});
