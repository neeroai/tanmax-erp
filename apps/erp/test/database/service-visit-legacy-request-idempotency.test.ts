// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { createLegacyCustomerVisitRequest, createLegacyCustomerVisitRequestFromSource } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("a historical idempotency key cannot silently create a second request", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: crypto.randomUUID(), legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
  const input = { visitTypeId: `${f.prefix}-type`, customerLocationId: null,
    locationDraft: { name: "Site", address: "Address", timezone: "America/Mexico_City" }, customerContactId: null,
    salesOrderId: null, quoteId: null, description: "Service", preferredWindows: [{ startsAt: "2099-01-05T09:00:00Z",
      endsAt: "2099-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }], sourceRef: null,
    idempotencyKey: `${f.prefix}-matched-key`, context: {} };
  const historicalKey = `${f.prefix}-historical-key`;
  const otherActor = { ...actor, companyId: other.companyId, customerId: other.customerId,
    legacyCompanyId: crypto.randomUUID(), legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
  const otherInput = { ...input, visitTypeId: `${other.prefix}-type` };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${input.visitTypeId},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id,"customerId","companyId",active) VALUES (${USER},${f.customerId},${f.companyId},true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${USER},${f.companyId},'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${f.companyId},${f.customerId},${actor.legacyCompanyId}::uuid,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId","customerId","userId","legacyCompanyId","legacyUserId","legacyClientId","createdBy") VALUES (${f.companyId},${f.customerId},${USER},${actor.legacyCompanyId}::uuid,${actor.legacyUserId}::uuid,${actor.legacyClientId}::uuid,${USER})`.execute(trx);
    });
    await seed(other, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${otherInput.visitTypeId},'Service','Service',${other.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id,"customerId","companyId",active) VALUES (${USER},${other.customerId},${other.companyId},true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${USER},${other.companyId},'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${other.companyId},${other.customerId},${otherActor.legacyCompanyId}::uuid,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId","customerId","userId","legacyCompanyId","legacyUserId","legacyClientId","createdBy") VALUES (${other.companyId},${other.customerId},${USER},${otherActor.legacyCompanyId}::uuid,${otherActor.legacyUserId}::uuid,${otherActor.legacyClientId}::uuid,${USER})`.execute(trx);
    });
    const created = await createLegacyCustomerVisitRequest(f.db, actor, input);
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("synthetic request failed");
    const unknownId = crypto.randomUUID();
    expect(await createLegacyCustomerVisitRequest(other.db, otherActor, otherInput)).toEqual({ ok: false, reason: "conflict" });
    for (const [externalId, key] of [[created.id, input.idempotencyKey], [unknownId, historicalKey]] as const) {
      await sql`INSERT INTO "serviceVisitLegacyRequestSnapshot" ("companyId","customerId","legacyCompanyId","externalRequestId","sourceVersion",snapshot,"createdBy")
        VALUES (${f.companyId},${f.customerId},${actor.legacyCompanyId}::uuid,${externalId}::uuid,0,
          jsonb_build_object('id',${externalId}::text,'empresa_id',${actor.legacyCompanyId}::text,'version',0,
            'source','customer','requester_kind','customer','requester_id',${actor.legacyClientId}::text,
            'idempotency_key',${key}::text,'windows','[]'::jsonb,'events','[]'::jsonb),${USER})`.execute(f.db);
    }
    expect(await createLegacyCustomerVisitRequest(f.db, actor, input)).toEqual(created);
    expect(await createLegacyCustomerVisitRequest(f.db, actor, { ...input, description: "Different" })).toEqual({ ok: false, reason: "conflict" });
    expect(await createLegacyCustomerVisitRequest(f.db, actor, { ...input, idempotencyKey: historicalKey })).toEqual({ ok: false, reason: "unavailable" });
    expect(await createLegacyCustomerVisitRequest(f.db, actor, { ...input, idempotencyKey: historicalKey, description: "Different" })).toEqual({ ok: false, reason: "unavailable" });
    expect(await createLegacyCustomerVisitRequest(other.db, otherActor, { ...otherInput, idempotencyKey: historicalKey })).toEqual({ ok: false, reason: "conflict" });
    expect(await createLegacyCustomerVisitRequestFromSource(f.db, actor, { type: "servicio", companyId: actor.legacyCompanyId,
      worksiteId: null, locationDraft: input.locationDraft, description: input.description, preferredWindows: input.preferredWindows,
      source: "customer", idempotencyKey: historicalKey, context: {} })).toEqual({ ok: false, reason: "unavailable" });
    await sql`UPDATE "serviceVisitLegacyRequest" SET "externalRequestId"=${crypto.randomUUID()}::uuid
      WHERE "companyId"=${f.companyId} AND "externalRequestId"=${created.id}::uuid`.execute(f.db);
    expect(await createLegacyCustomerVisitRequest(f.db, actor, input)).toEqual({ ok: false, reason: "unavailable" });
    const count = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitRequest" WHERE "companyId"=${f.companyId}`.execute(f.db);
    expect(count.rows).toEqual([{ count: "1" }]);
    const raceKey = `${f.prefix}-concurrent-customer-key`;
    const outcomes = await Promise.all([
      createLegacyCustomerVisitRequest(f.db, actor, { ...input, idempotencyKey: raceKey }),
      createLegacyCustomerVisitRequest(other.db, otherActor, { ...otherInput, idempotencyKey: raceKey })
    ]);
    expect(outcomes.filter((result) => result.ok)).toHaveLength(1);
    expect(outcomes.filter((result) => !result.ok)).toEqual([{ ok: false, reason: "conflict" }]);
  } finally { await f.cleanup(); await other.cleanup(); }
});
