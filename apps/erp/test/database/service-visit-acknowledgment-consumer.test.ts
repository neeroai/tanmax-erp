// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { consumeServiceVisitAcknowledgment } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-acknowledgment-consumer";
import { stageServiceVisitDeliveries } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-delivery-stage";
import { recoverVisitDeliveryAttempts } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-delivery-recovery";
import { createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("disabled acknowledgement consumer sends only a verified immutable message through the company Resend account", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: crypto.randomUUID(), legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
  const typeId = `${f.prefix}-type`;
  let sourceCompany = actor.legacyCompanyId;
  let verified = true;
  let sends = 0;
  let accepted = true;
  const domainId = '20000000-0000-4000-8000-000000000001';
  const source = { from() { return { select() { return this; }, eq() { return this; }, limit() { return this; },
    async abortSignal() { return { data: [{ id: actor.legacyClientId, empresa_id: sourceCompany, auth_user_id: actor.legacyUserId,
      status: 'active', email: 'customer@example.invalid' }], error: null }; } }; } } as unknown as SupabaseClient;
  let body: Record<string, unknown> | undefined;
  const fakeFetch: typeof fetch = async (url, options) => {
    if (url === 'https://api.resend.com/emails') {
      sends += 1;
      const headers = new Headers(options?.headers);
      expect(headers.get('authorization')).toBe('Bearer synthetic');
      expect(headers.get('idempotency-key')).toMatch(/^visit-ack\/[0-9a-f]{64}$/);
      body = JSON.parse(options?.body as string);
      return accepted ? Response.json({ id: '30000000-0000-4000-8000-000000000001' }) : Response.json({}, { status: 503 });
    }
    expect(url).toBe(`https://api.resend.com/domains/${domainId}`);
    return Response.json({ object: 'domain', id: domainId, name: 'example.invalid', status: verified ? 'verified' : 'pending', capabilities: { sending: 'enabled' } });
  };
  const brand = { companyName: 'Synthetic company', legalName: 'Synthetic company SA', legalAddress: 'Synthetic address',
    logoUrl: 'https://example.invalid/logo.png', portalUrl: 'https://example.invalid/portal', supportEmail: 'help@example.invalid',
    buttonColor: '#103e78', buttonTextColor: '#ffffff' };
  const template = { subject: 'Solicitud recibida', heading: 'Acuse', preheader: 'Revisamos tu solicitud y te escribimos para confirmar.',
    body: 'Revisamos tu solicitud.', typeLabel: 'Tipo', siteLabel: 'Proyecto', windowsLabel: 'Horarios', buttonLabel: 'Ver solicitud',
    fallbackLabel: 'Abre este enlace:', helpText: 'Para ayuda:', reasonText: 'Recibes este correo por tu solicitud.' };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy") VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active) VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${actor.legacyCompanyId}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${actor.legacyCompanyId}::uuid, ${actor.legacyUserId}::uuid, ${actor.legacyClientId}::uuid, ${USER})`.execute(trx);
    });
    const create = (key: string) => createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: null,
      locationDraft: { name: 'Site <script>alert(1)</script>', address: 'Street', timezone: 'UTC' }, customerContactId: null, salesOrderId: null, quoteId: null,
      description: 'Service', sourceRef: null, idempotencyKey: `${f.prefix}-${key}`, context: {},
      preferredWindows: [{ startsAt: '2099-01-05T09:00:00Z', endsAt: '2099-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    const first = await create('delivery-claim-1');
    expect(first.ok).toBe(true);
    await stageServiceVisitDeliveries(db, f.companyId);
    const findAttempt = async (externalId: string) => (await sql<{ id: string }>`SELECT a.id FROM "serviceVisitRequestDeliveryAttempt" a
      JOIN "serviceVisitRequestDelivery" d ON d.id=a."deliveryId" AND d."companyId"=a."companyId"
      JOIN "serviceVisitRequestEvent" e ON e.id=d."eventId" AND e."companyId"=d."companyId"
      JOIN "serviceVisitLegacyRequest" m ON m."requestId"=e."requestId" AND m."companyId"=e."companyId"
      WHERE a."companyId"=${f.companyId} AND a.channel='email' AND d."recipientType"='customer' AND m."externalRequestId"=${externalId}::uuid`.execute(db)).rows[0].id;
    const seal = async (externalId: string, attachments: unknown[] = []) => {
      await sql`INSERT INTO "serviceVisitRequestAttachmentSeal" ("companyId", "customerId", "requestId", "eventId", "legacyCompanyId", "legacyClientId", "externalRequestId", "sourceRevision", attachments, "verifiedBy", "verifiedAt")
        SELECT ${f.companyId}, ${f.customerId}, m."requestId", e.id, ${actor.legacyCompanyId}::uuid, ${actor.legacyClientId}::uuid, m."externalRequestId", 'synthetic-closed-source', ${JSON.stringify(attachments)}::jsonb, ${USER}, now()
        FROM "serviceVisitLegacyRequest" m JOIN "serviceVisitRequestEvent" e ON e."requestId"=m."requestId" AND e."companyId"=m."companyId" AND e."eventType"='submitted'
        WHERE m."companyId"=${f.companyId} AND m."externalRequestId"=${externalId}::uuid`.execute(db);
    };
    if (!first.ok) throw new Error('request missing');
    const attemptId = await findAttempt(first.id);
    const input = { companyId: f.companyId, attemptId, expectedVersion: 0 };
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    expect(await consumeServiceVisitAcknowledgment(db, source, { ...input, companyId: 'another-company' }, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    await sql`INSERT INTO integration (id, jsonschema) VALUES ('email', '{"type":"object"}'::json) ON CONFLICT (id) DO NOTHING`.execute(db);
    await sql`INSERT INTO "companyIntegration" (id, "companyId", active, metadata) VALUES ('email', ${f.companyId}, true, ${JSON.stringify({ provider: 'resend', fromEmail: 'sender@example.invalid', resendDomainId: domainId })}::json)`.execute(db);
    await sql`SELECT public.upsert_integration_secret(${f.companyId}, 'email', '{"apiKey":"synthetic"}'::jsonb)`.execute(db);
    await sql`UPDATE "companyIntegration" SET metadata=${JSON.stringify({ provider: 'smtp', fromEmail: 'sender@example.invalid', resendDomainId: domainId })}::json WHERE id='email' AND "companyId"=${f.companyId}`.execute(db);
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    await sql`UPDATE "companyIntegration" SET metadata=${JSON.stringify({ provider: 'resend', fromEmail: 'sender@example.invalid', resendDomainId: domainId })}::json WHERE id='email' AND "companyId"=${f.companyId}`.execute(db);
    sourceCompany = crypto.randomUUID();
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    sourceCompany = actor.legacyCompanyId;
    verified = false;
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    verified = true;
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    await sql`INSERT INTO "serviceVisitEmailPublication" ("companyId", "eventType", "sourcePublicationId", "sourceVersion", "approvedBy", "verifiedBy", "verifiedAt", identity, template)
      VALUES (${f.companyId}, 'submitted', ${crypto.randomUUID()}::uuid, 'v1', ${USER}, ${USER}, now(), ${JSON.stringify(brand)}::jsonb, ${JSON.stringify(template)}::jsonb)`.execute(db);
    await sql`UPDATE "serviceVisitEmailPublication" SET identity=${JSON.stringify({ ...brand, portalUrl: 'http://insecure.invalid/' })}::jsonb WHERE "companyId"=${f.companyId}`.execute(db);
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    await sql`UPDATE "serviceVisitEmailPublication" SET identity=${JSON.stringify(brand)}::jsonb WHERE "companyId"=${f.companyId}`.execute(db);
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    await seal(first.id);
    await sql`UPDATE "serviceVisitType" SET name='Changed after submission' WHERE id=${typeId} AND "companyId"=${f.companyId}`.execute(db);
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { fetch: fakeFetch })).toEqual({ status: 'blocked' });
    expect(sends).toBe(0);
    const results = await Promise.all([
      consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch }),
      consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })
    ]);
    expect(results.map((value) => value.status).sort()).toEqual(['blocked', 'delivered']);
    expect(sends).toBe(1);
    expect(body?.from).toBe('sender@example.invalid');
    expect(body?.to).toEqual(['customer@example.invalid']);
    expect(body?.reply_to).toBe('help@example.invalid');
    expect(body?.subject).toBe('Solicitud recibida');
    expect(body?.html).toContain('&lt;script&gt;');
    expect(await consumeServiceVisitAcknowledgment(db, source, input, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    const second = await create('delivery-claim-2');
    if (!second.ok) throw new Error('second request missing');
    await seal(second.id);
    await stageServiceVisitDeliveries(db, f.companyId);
    const retry = { ...input, attemptId: await findAttempt(second.id) };
    accepted = false;
    expect(await consumeServiceVisitAcknowledgment(db, source, retry, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'uncertain' });
    expect(await consumeServiceVisitAcknowledgment(db, source, retry, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    expect(sends).toBe(2);
    const withFiles = await create('delivery-claim-with-files');
    if (!withFiles.ok) throw new Error('request missing');
    await seal(withFiles.id, [{ name: 'photo.jpg' }]);
    await stageServiceVisitDeliveries(db, f.companyId);
    expect(await consumeServiceVisitAcknowledgment(db, source, { ...input, attemptId: await findAttempt(withFiles.id) }, { enabled: true, fetch: fakeFetch })).toEqual({ status: 'blocked' });
    expect(sends).toBe(2);

  } finally {
    await db.destroy();
    await f.cleanup();
    await f.db.destroy();
  }
});
