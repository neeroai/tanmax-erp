// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext, type ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { submitLegacyCustomerVisitRequest } from "../../app/modules/service/service.server";
import { createLegacyCustomerVisitRequestFromSource, reconcileLegacyVisitReference } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("legacy request references are scoped, locked and idempotent", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  const company = crypto.randomUUID();
  const sourceUser = crypto.randomUUID();
  const sourceClient = crypto.randomUUID();
  const sourceSite = crypto.randomUUID();
  const sourceContact = crypto.randomUUID();
  const sourceOrder = crypto.randomUUID();
  const sourceQuote = crypto.randomUUID();
  const type = `${f.prefix}-type`;
  const site = `${f.prefix}-site`;
  const contact = `${f.prefix}-contact`;
  const order = `${f.prefix}-order`;
  const quote = `${f.prefix}-quote`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: company, legacyClientId: sourceClient, legacyUserId: sourceUser };
  const ctx = { actor: { type: 'user', userId: staff, role: 'employee' }, company: { id: f.companyId },
    auditUserId: staff, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  const input = { companyId: company, type: 'servicio' as const, worksiteId: sourceSite, locationDraft: null, contactId: sourceContact,
    orderId: sourceOrder, quoteId: sourceQuote, description: 'Service', source: 'customer' as const, sourceRef: null,
    idempotencyKey: `${f.prefix}-source-request`, context: {}, preferredWindows: [{ startsAt: '2099-01-05T09:00:00Z', endsAt: '2099-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }] };
  const legacy = { from() { let id = ''; return { select() { return this; }, eq(_column: string, value: string) { id = value; return this; },
    async limit() { return { data: [{ id, empresa_id: company }], error: null }; } }; } } as unknown as SupabaseClient;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${f.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${company}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${company}::uuid, ${sourceUser}::uuid, ${sourceClient}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${type}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyType" ("companyId", "visitTypeId", "externalCode", "createdBy") VALUES (${f.companyId}, ${type}, 'servicio', ${USER})`.execute(trx);
      await sql`INSERT INTO address (id, "addressLine1", "companyId") VALUES (${`${site}-address`}, 'Street', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId") VALUES (${site}, 'Site', ${f.customerId}, ${`${site}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyLocation" ("companyId", "customerId", "customerLocationId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${site}, ${sourceSite}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO contact (id, "companyId", "firstName") VALUES (${`${contact}-person`}, ${f.companyId}, 'Person')`.execute(trx);
      await sql`INSERT INTO "customerContact" (id, "contactId", "customerId", "companyId") VALUES (${contact}, ${`${contact}-person`}, ${f.customerId}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode", "exchangeRate", "locationId", status, "companyId", "createdBy")
        VALUES (${order}, 'ORDER-1', ${f.customerId}, 'USD', 1, ${f.locationId}, 'Ready', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO quote (id, "quoteId", "customerId", status, "currencyCode", "exchangeRate", "companyId", "createdBy")
        VALUES (${quote}, 'QUOTE-1', ${f.customerId}, 'Draft', 'USD', 1, ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyOrder" ("companyId", "customerId", "salesOrderId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${order}, ${sourceOrder}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyQuote" ("companyId", "customerId", "quoteId", "externalId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${quote}, ${sourceQuote}::uuid, ${USER})`.execute(trx);
    });
    expect(await reconcileLegacyVisitReference(ctx, legacy, { legacyCompanyId: company, referenceType: 'contact', externalId: sourceContact, targetId: contact })).toEqual({ ok: true });
    expect(await reconcileLegacyVisitReference(ctx, legacy, { legacyCompanyId: company, referenceType: 'contact', externalId: sourceContact, targetId: `${other.prefix}-contact` })).toEqual({ ok: false, reason: 'forbidden' });
    expect(await createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, companyId: crypto.randomUUID() })).toEqual({ ok: false, reason: 'forbidden' });
    expect(await createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, worksiteId: site })).toEqual({ ok: false, reason: 'validation' });
    expect(await createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, contactId: crypto.randomUUID() })).toEqual({ ok: false, reason: 'validation' });
    expect(await createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, preferredWindows: [{ ...input.preferredWindows[0], startsAt: '2000-01-01T09:00:00Z', endsAt: '2000-01-01T10:00:00Z' }] })).toEqual({ ok: false, reason: 'tooEarly' });
    const [first, replay] = await Promise.all([createLegacyCustomerVisitRequestFromSource(db, actor, input), createLegacyCustomerVisitRequestFromSource(db, actor, input)]);
    expect(first.ok).toBe(true);
    expect(replay).toEqual(first);
    const system = createServiceContext({ actor: { type: 'system', onBehalfOf: 'system' },
      company: { id: f.companyId, groupId: f.groupId }, caller: {} as never,
      system: () => ({}) as never, pg: () => db, kv: () => ({}) as never });
    const viaService = await submitLegacyCustomerVisitRequest(system, { actor, request: input });
    expect(viaService.error).toBeNull();
    expect(viaService.data).toEqual(first.ok && { id: first.id, idempotencyKey: first.idempotencyKey });
    const wrongContext = createServiceContext({ actor: { type: 'system', onBehalfOf: 'system' },
      company: { id: other.companyId, groupId: other.groupId }, caller: {} as never,
      system: () => ({}) as never, pg: () => db, kv: () => ({}) as never });
    expect((await submitLegacyCustomerVisitRequest(wrongContext, { actor, request: input })).error?.category).toBe('forbidden');

    expect(await createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, context: { changed: true } })).toEqual({ ok: false, reason: 'conflict' });
    const stored = await sql<{ customerLocationId: string; customerContactId: string; salesOrderId: string; quoteId: string }>`SELECT "customerLocationId", "customerContactId", "salesOrderId", "quoteId" FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}`.execute(db);
    expect(stored.rows).toEqual([{ customerLocationId: site, customerContactId: contact, salesOrderId: order, quoteId: quote }]);
    let release!: () => void; let locked!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    const ready = new Promise<void>((resolve) => { locked = resolve; });
    const deletion = db.transaction().execute(async (trx) => {
      await sql`DELETE FROM "serviceVisitLegacyContact" WHERE "companyId" = ${f.companyId} AND "externalId" = ${sourceContact}::uuid`.execute(trx);
      locked(); await wait;
    });
    await ready;
    let settled = false;
    const denied = createLegacyCustomerVisitRequestFromSource(db, actor, { ...input, idempotencyKey: 'source-request-2' }).then((result) => { settled = true; return result; });
    try { await new Promise((resolve) => setTimeout(resolve, 100)); expect(settled).toBe(false); }
    finally { release(); await deletion; }
    expect(await denied).toEqual({ ok: false, reason: 'validation' });
  } finally { await db.destroy(); await other.cleanup(); await f.cleanup(); }
});
