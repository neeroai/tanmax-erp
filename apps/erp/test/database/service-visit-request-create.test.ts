// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createLegacyCustomerVisitRequest, decideCustomerVisitRequest, listLegacyCustomerVisitRequests, reconcileLegacyVisitCustomer, reconcileLegacyVisitReference, reconcileLegacyVisitResource, resolveCustomerVisitRequestSite } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("a customer request is atomic, tenant scoped and idempotent", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const concurrentDb = await connectLocalTestDatabase({ maxConnections: 2 });
  const typeId = `${f.prefix}-type`;
  const staffId = crypto.randomUUID();
  const actor = {
    ok: true as const,
    companyId: f.companyId,
    customerId: f.customerId,
    userId: USER,
    legacyCompanyId: crypto.randomUUID(),
    legacyClientId: crypto.randomUUID(),
    legacyUserId: crypto.randomUUID()
  };
  const request = {
    visitTypeId: typeId,
    customerLocationId: null,
    locationDraft: { name: "Site", address: "Address", timezone: "America/Mexico_City" },
    customerContactId: null,
    salesOrderId: null,
    quoteId: null,
    description: "Service",
    preferredWindows: [{ startsAt: "2099-01-05T09:00:00Z", endsAt: "2099-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }],
    sourceRef: null,
    idempotencyKey: `${f.prefix}-request-key-1`,
    context: {}
  };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active)
        VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "user" (id, email) VALUES (${staffId}, ${`${staffId}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role)
        VALUES (${staffId}, ${f.companyId}, 'employee')`.execute(trx);
    });
    const ctx = {
      actor: { type: "user", userId: staffId, role: "employee" },
      company: { id: f.companyId },
      auditUserId: staffId,
      asSystem: { pg: concurrentDb },
      can: () => true
    } as unknown as ServiceContext;
    const legacy = {
      auth: { admin: { getUserById: async () => ({ data: { user: { id: actor.legacyUserId } }, error: null }) } },
      from: () => ({ select() { return this; }, eq() { return this; }, async limit() {
        return { data: [{ id: actor.legacyClientId, empresa_id: actor.legacyCompanyId, auth_user_id: actor.legacyUserId, status: "active" }], error: null };
      } })
    } as unknown as SupabaseClient;
    const identity = { legacyCompanyId: actor.legacyCompanyId, legacyUserId: actor.legacyUserId,
      legacyClientId: actor.legacyClientId, customerId: f.customerId, userId: USER };
    const [mapped, remapped] = await Promise.all([
      reconcileLegacyVisitCustomer(ctx, legacy, identity),
      reconcileLegacyVisitCustomer(ctx, legacy, identity)
    ]);
    expect(mapped).toEqual({ ok: true });
    expect(remapped).toEqual({ ok: true });
    expect(await reconcileLegacyVisitCustomer(ctx, legacy, { ...identity, customerId: other.customerId }))
      .toEqual({ ok: false, reason: "forbidden" });
    const [first, replay] = await Promise.all([
      createLegacyCustomerVisitRequest(concurrentDb, actor, request),
      createLegacyCustomerVisitRequest(concurrentDb, actor, request)
    ]);
    expect(first.ok).toBe(true);
    expect(replay).toEqual(first);
    expect(await createLegacyCustomerVisitRequest(f.db, actor, { ...request, description: "Different" }))
      .toEqual({ ok: false, reason: "conflict" });
    expect(await createLegacyCustomerVisitRequest(f.db, { ...actor, customerId: other.customerId }, { ...request, idempotencyKey: "request-key-2" }))
      .toEqual({ ok: false, reason: "forbidden" });
    const otherActor = { ...actor, legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
    await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
      VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${otherActor.legacyCompanyId}::uuid,
        ${otherActor.legacyUserId}::uuid, ${otherActor.legacyClientId}::uuid, ${USER})`.execute(f.db);
    const own = await listLegacyCustomerVisitRequests(f.db, actor);
    const others = await listLegacyCustomerVisitRequests(f.db, otherActor);
    expect(own.ok && own.requests.map((row) => row.externalId)).toEqual([first.ok && first.id]);
    expect(others).toEqual({ ok: true, requests: [] });
    const counts = await sql<{ requests: string; windows: string; commands: string; events: string }>`
      SELECT (SELECT count(*) FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}) AS requests,
        (SELECT count(*) FROM "serviceVisitRequestWindow" WHERE "companyId" = ${f.companyId}) AS windows,
        (SELECT count(*) FROM "serviceVisitRequestCommand" WHERE "companyId" = ${f.companyId}) AS commands,
        (SELECT count(*) FROM "serviceVisitRequestEvent" WHERE "companyId" = ${f.companyId}) AS events`.execute(f.db);
    expect(counts.rows[0]).toEqual({ requests: "1", windows: "1", commands: "1", events: "1" });

    const received = await sql<{ recipientType: string; recipientId: string; status: string }>`
      SELECT d."recipientType", d."recipientId", d.status FROM "serviceVisitRequestDelivery" d
      JOIN "serviceVisitRequestEvent" e ON e.id = d."eventId" AND e."companyId" = d."companyId"
      WHERE d."companyId" = ${f.companyId} AND e."eventType" = 'submitted' ORDER BY d."recipientType"`.execute(f.db);
    expect(received.rows).toEqual([
      { recipientType: 'customer', recipientId: actor.legacyClientId, status: 'pending' },
      { recipientType: 'internal', recipientId: 'citas_operations', status: 'pending' }
    ]);
    const internal = await sql<{ id: string }>`SELECT id FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    const siteId = `${f.prefix}-site`;
    const wrongSiteId = `${other.prefix}-site`;
    await seed(f, async (trx) => {
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${siteId}, 'Site', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${siteId}-2-address`}, 'Street 2', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${`${siteId}-2`}, 'Site 2', ${f.customerId}, ${`${siteId}-2-address`}, ${f.companyId})`.execute(trx);
    });
    await seed(other, async (trx) => {
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${wrongSiteId}-address`}, 'Street', ${other.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${wrongSiteId}, 'Site', ${other.customerId}, ${`${wrongSiteId}-address`}, ${other.companyId})`.execute(trx);
    });
    const sourceReferences = {
      from(table: string) {
        let selected = '';
        return { select() { return this; }, eq(_key: string, value: string) { selected = value; return this; },
          async limit() { return { data: table === 'cita_tipos' ? [{ code: selected }] : [{ id: selected, empresa_id: actor.legacyCompanyId }], error: null }; } };
      }
    } as unknown as SupabaseClient;
    const legacySite = crypto.randomUUID();
    const reference = { legacyCompanyId: actor.legacyCompanyId, referenceType: 'location', externalId: legacySite, targetId: siteId };
    const [linked, linkedAgain] = await Promise.all([
      reconcileLegacyVisitReference(ctx, sourceReferences, reference),
      reconcileLegacyVisitReference(ctx, sourceReferences, reference)
    ]);
    expect(linked).toEqual({ ok: true });
    expect(linkedAgain).toEqual(linked);
    expect(await reconcileLegacyVisitReference(ctx, sourceReferences, { ...reference, targetId: `${siteId}-2` }))
      .toEqual({ ok: false, reason: 'conflict' });
    expect(await reconcileLegacyVisitReference(ctx, sourceReferences, { ...reference, targetId: wrongSiteId }))
      .toEqual({ ok: false, reason: 'forbidden' });
    expect(await reconcileLegacyVisitReference(ctx, sourceReferences, { ...reference, referenceType: 'visitType', externalId: 'instalacion', targetId: typeId }))
      .toEqual({ ok: false, reason: 'forbidden' });
    expect(await reconcileLegacyVisitReference(ctx, sourceReferences, { ...reference, referenceType: 'visitType', externalId: 'servicio', targetId: typeId }))
      .toEqual({ ok: true });
    const sourceResources = {
      from() { let selected = ''; return { select() { return this; },
        eq(_key: string, value: string) { selected = value; return this; },
        async limit() { return { data: [{ id: selected, empresa_id: actor.legacyCompanyId, kind: 'facility', active: true }], error: null }; }
      }; }
    } as unknown as SupabaseClient;
    const mapping = { legacyCompanyId: actor.legacyCompanyId, externalId: crypto.randomUUID(), targetId: f.locationId };
    const [resourceMapped, resourceRemapped] = await Promise.all([
      reconcileLegacyVisitResource(ctx, sourceResources, mapping), reconcileLegacyVisitResource(ctx, sourceResources, mapping)
    ]);
    expect(resourceMapped).toEqual({ ok: true });
    expect(resourceRemapped).toEqual(resourceMapped);
    expect(await reconcileLegacyVisitResource(ctx, sourceResources, { ...mapping, externalId: crypto.randomUUID() }))
      .toEqual({ ok: false, reason: 'conflict' });
    expect(await reconcileLegacyVisitResource(ctx, sourceResources, { ...mapping, targetId: other.locationId }))
      .toEqual({ ok: false, reason: 'forbidden' });
    expect(await reconcileLegacyVisitResource({ ...ctx, can: () => false } as ServiceContext, sourceResources, mapping))
      .toEqual({ ok: false, reason: 'forbidden' });
    const inactiveResources = {
      from() { return { select() { return this; }, eq() { return this; }, async limit() {
        return { data: [{ id: inactiveMapping.externalId, empresa_id: actor.legacyCompanyId, kind: 'facility', active: false }], error: null };
      } }; }
    } as unknown as SupabaseClient;
    const inactiveMapping = { legacyCompanyId: actor.legacyCompanyId, externalId: crypto.randomUUID(), targetId: f.otherLocationId };
    expect(await reconcileLegacyVisitResource(ctx, inactiveResources, inactiveMapping)).toEqual({ ok: true });
    const inactive = await sql<{ active: boolean; verified: boolean }>`SELECT active, "verifiedAt" IS NOT NULL AS verified
      FROM "serviceVisitResource" WHERE "companyId" = ${f.companyId} AND "externalId" = ${inactiveMapping.externalId}::uuid`.execute(f.db);
    expect(inactive.rows).toEqual([{ active: false, verified: true }]);
    const resolution = { requestId: internal.rows[0].id, expectedVersion: 0, customerLocationId: siteId, idempotencyKey: 'resolve-site' };
    expect(await resolveCustomerVisitRequestSite(ctx, { ...resolution, customerLocationId: wrongSiteId }))
      .toEqual({ ok: false, reason: 'validation' });
    const [resolved, resolvedAgain] = await Promise.all([
      resolveCustomerVisitRequestSite(ctx, resolution), resolveCustomerVisitRequestSite(ctx, resolution)
    ]);
    expect(resolved).toEqual({ ok: true, requestId: resolution.requestId, version: 1 });
    expect(resolvedAgain).toEqual(resolved);
    expect(await resolveCustomerVisitRequestSite(ctx, { ...resolution, idempotencyKey: 'resolve-site-2' }))
      .toEqual({ ok: false, reason: 'conflict' });
    const site = await sql<{ customerLocationId: string; locationDraft: unknown; requestPayload: { locationDraft: { name: string } } }>`
      SELECT "customerLocationId", "locationDraft", "requestPayload" FROM "serviceVisitRequest"
      WHERE id = ${resolution.requestId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(site.rows[0].customerLocationId).toBe(siteId);
    expect(site.rows[0].locationDraft).toBeNull();
    expect(site.rows[0].requestPayload.locationDraft.name).toBe('Site');
    const decision = { requestId: internal.rows[0].id, expectedVersion: 1, to: "rejected", reason: "Unavailable", idempotencyKey: "decision-key-1" };
    expect(await decideCustomerVisitRequest({ ...ctx, can: () => false } as ServiceContext, decision))
      .toEqual({ ok: false, reason: "forbidden" });
    const [decided, repeated] = await Promise.all([
      decideCustomerVisitRequest(ctx, decision),
      decideCustomerVisitRequest(ctx, decision)
    ]);
    expect(decided).toEqual({ ok: true, requestId: decision.requestId, status: "rejected", version: 2 });
    expect(repeated).toEqual(decided);
    expect(await decideCustomerVisitRequest(ctx, { ...decision, reason: "Different" })).toEqual({ ok: false, reason: "conflict" });
    expect(await decideCustomerVisitRequest(ctx, { ...decision, idempotencyKey: "decision-key-2" })).toEqual({ ok: false, reason: "conflict" });
    const delivery = await sql<{ n: string }>`SELECT count(*) AS n FROM "serviceVisitRequestDelivery" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    expect(delivery.rows[0].n).toBe("3");

    let releaseAccount!: () => void;
    let signalAccountHeld!: () => void;
    const accountHeld = new Promise<void>((resolve) => { signalAccountHeld = resolve; });
    const waitForAccountRelease = new Promise<void>((resolve) => { releaseAccount = resolve; });
    const disableAccount = concurrentDb.transaction().execute(async (trx) => {
      await sql`UPDATE "customerAccount" SET active = false WHERE id = ${actor.userId} AND "companyId" = ${f.companyId}`.execute(trx);
      signalAccountHeld();
      await waitForAccountRelease;
    });
    await accountHeld;
    let accountSettled = false;
    const afterDisable = createLegacyCustomerVisitRequest(concurrentDb, actor, { ...request, idempotencyKey: "inactive-account" })
      .then((result) => { accountSettled = true; return result; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(accountSettled).toBe(false);
    } finally {
      releaseAccount();
      await disableAccount;
    }
    expect(await afterDisable).toEqual({ ok: false, reason: "forbidden" });
    expect(await listLegacyCustomerVisitRequests(concurrentDb, actor)).toEqual({ ok: false, reason: "forbidden" });
    await sql`UPDATE "customerAccount" SET active = true WHERE id = ${actor.userId} AND "companyId" = ${f.companyId}`.execute(f.db);

    let releaseMembership!: () => void; let signalMembershipHeld!: () => void;
    const membershipHeld = new Promise<void>((resolve) => { signalMembershipHeld = resolve; });
    const waitForMembership = new Promise<void>((resolve) => { releaseMembership = resolve; });
    const removeMembership = concurrentDb.transaction().execute(async (trx) => {
      await sql`DELETE FROM "userToCompany" WHERE "userId" = ${actor.userId} AND "companyId" = ${f.companyId}`.execute(trx);
      signalMembershipHeld(); await waitForMembership;
    });
    await membershipHeld;
    let membershipSettled = false;
    const afterMembershipRemoval = createLegacyCustomerVisitRequest(concurrentDb, actor, { ...request, idempotencyKey: "missing-membership" })
      .then((result) => { membershipSettled = true; return result; });
    try { await new Promise((resolve) => setTimeout(resolve, 100)); expect(membershipSettled).toBe(false); }
    finally { releaseMembership(); await removeMembership; }
    expect(await afterMembershipRemoval).toEqual({ ok: false, reason: "forbidden" });
    await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${actor.userId}, ${f.companyId}, 'customer')`.execute(f.db);

    let releaseAccountDelete!: () => void; let signalAccountDelete!: () => void;
    const accountDeleted = new Promise<void>((resolve) => { signalAccountDelete = resolve; });
    const waitForAccountDelete = new Promise<void>((resolve) => { releaseAccountDelete = resolve; });
    const deleteAccount = concurrentDb.transaction().execute(async (trx) => {
      await sql`DELETE FROM "customerAccount" WHERE id = ${actor.userId} AND "companyId" = ${f.companyId}`.execute(trx);
      signalAccountDelete(); await waitForAccountDelete;
    });
    await accountDeleted;
    let deletionSettled = false;
    const afterAccountDelete = createLegacyCustomerVisitRequest(concurrentDb, actor, { ...request, idempotencyKey: "deleted-account" })
      .then((result) => { deletionSettled = true; return result; });
    try { await new Promise((resolve) => setTimeout(resolve, 100)); expect(deletionSettled).toBe(false); }
    finally { releaseAccountDelete(); await deleteAccount; }
    expect(await afterAccountDelete).toEqual({ ok: false, reason: "forbidden" });
    await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active)
      VALUES (${actor.userId}, ${actor.customerId}, ${actor.companyId}, true)`.execute(f.db);
    await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
      VALUES (${actor.companyId}, ${actor.customerId}, ${actor.userId}, ${actor.legacyCompanyId}::uuid,
        ${actor.legacyUserId}::uuid, ${actor.legacyClientId}::uuid, ${USER})`.execute(f.db);

    let releaseIdentity!: () => void;
    let signalIdentityHeld!: () => void;
    const identityHeld = new Promise<void>((resolve) => { signalIdentityHeld = resolve; });
    const waitForIdentityRelease = new Promise<void>((resolve) => { releaseIdentity = resolve; });
    const revokeIdentity = concurrentDb.transaction().execute(async (trx) => {
      await sql`DELETE FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = ${actor.legacyClientId}::uuid
        AND "companyId" = ${f.companyId}`.execute(trx);
      signalIdentityHeld();
      await waitForIdentityRelease;
    });
    await identityHeld;
    let identitySettled = false;
    const afterRevocation = createLegacyCustomerVisitRequest(concurrentDb, actor, { ...request, idempotencyKey: "request-key-3" })
      .then((result) => { identitySettled = true; return result; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(identitySettled).toBe(false);
    } finally {
      releaseIdentity();
      await revokeIdentity;
    }
    expect(await afterRevocation).toEqual({ ok: false, reason: "forbidden" });

    let release!: () => void;
    let signalHeld!: () => void;
    const held = new Promise<void>((resolve) => { signalHeld = resolve; });
    const waitForRelease = new Promise<void>((resolve) => { release = resolve; });
    const revoke = concurrentDb.transaction().execute(async (trx) => {
      await sql`UPDATE "userToCompany" SET role = 'customer' WHERE "userId" = ${staffId} AND "companyId" = ${f.companyId}`.execute(trx);
      signalHeld();
      await waitForRelease;
    });
    await held;
    let settled = false;
    const denied = decideCustomerVisitRequest(ctx, { ...decision, idempotencyKey: "decision-key-3" }).then((result) => { settled = true; return result; });
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(settled).toBe(false);
    } finally {
      release();
      await revoke;
    }
    expect(await denied).toEqual({ ok: false, reason: "forbidden" });
  } finally {
    await concurrentDb.destroy();
    await other.cleanup();
    await f.cleanup();
  }
});
