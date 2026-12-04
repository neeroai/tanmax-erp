// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { createLegacyCustomerVisitRequest, readLegacyCustomerVisitAttachment } from "../../app/modules/service/service.service";
import { observeLegacyVisitAttachment } from "../../app/modules/service/service.visit-source-attachments";
import { copyObservedLegacyVisitAttachment, removeOrphanVisitAttachmentCopy } from "../../app/modules/service/service.visit-attachment-copy";
import { sealInitialWhatsappVisitAttachments } from "../../app/modules/service/service.visit-attachment-seal";
import { stageServiceVisitDeliveries } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-delivery-stage";
import { consumeServiceVisitAcknowledgment } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-acknowledgment-consumer";
import { createHash } from "node:crypto";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("reconciles observed WhatsApp photos before and after a request without certifying the set", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID(), thread = crypto.randomUUID(), message = crypto.randomUUID();
  const beforeId = crypto.randomUUID(), afterId = crypto.randomUUID();
  const typeId = `${f.prefix}-type`;
  const actor = { ok: true as const, companyId: f.companyId, customerId: f.customerId, userId: USER,
    legacyCompanyId: crypto.randomUUID(), legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
  const objects = new Map<string, Uint8Array>();
  let failDownload = false;
  const fakeStorage = { from(bucket: string) { return {
    async upload(key: string, bytes: Uint8Array) {
      expect(bucket).toBe(f.companyId);
      if (objects.has(key)) return { data: null, error: { message: 'already exists' } };
      objects.set(key, new Uint8Array(bytes)); return { data: { path: key }, error: null };
    },
    async download(key: string) { if (failDownload) { failDownload = false; return { data: null, error: { message: 'interrupted' } }; }
      const value = objects.get(key); return value ? { data: new Blob([value.slice().buffer as ArrayBuffer]), error: null } : { data: null, error: { message: 'missing' } }; },
    async remove(keys: string[]) { for (const key of keys) objects.delete(key); return { data: [], error: null }; }
  }; } };
  const ctx = { actor: { type: 'user', userId: staff, role: 'employee' }, company: { id: f.companyId }, auditUserId: staff,
    asSystem: { pg: db, supabase: { storage: fakeStorage } }, can: () => true } as unknown as ServiceContext;
  const before = { id: beforeId, mensaje_id: message, nombre: 'before.jpg', tipo: 'image/jpeg', tamano: 3, blob_path: 'https://blob.invalid/inbox/whatsapp/123456789/wamid.synthetic/before.jpg',
    inbox_mensajes: { id: message, hilo_id: thread, direccion: 'entrante', message_id: 'wamid.synthetic', clave: 'wa:wamid.synthetic', buzones: ['123456789'],
      inbox_hilos: { id: thread, canal: 'whatsapp', cuenta: '123456789' } } };
  const after = { ...before, id: afterId, nombre: 'after.jpg', blob_path: 'https://blob.invalid/inbox/whatsapp/123456789/wamid.synthetic/after.jpg' };
  const third = { ...before, id: crypto.randomUUID(), nombre: 'third.jpg', blob_path: 'https://blob.invalid/inbox/whatsapp/123456789/wamid.synthetic/third.jpg' };
  const fourth = { ...before, id: crypto.randomUUID(), nombre: 'fourth.jpg', blob_path: 'https://blob.invalid/inbox/whatsapp/123456789/wamid.synthetic/fourth.jpg' };
  let sourceCompany = actor.legacyCompanyId;
  let externalId = '';
  let lateListed = false;
  let spoolEnabled = false;
  let spoolCompany = actor.legacyCompanyId;
  const source = { from(table: string) {
    const filters: [string, unknown][] = [];
    return { select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; }, limit() { return this; },
      async abortSignal() {
        const rows: Record<string, unknown>[] = table === 'clients'
          ? [{ id: actor.legacyClientId, empresa_id: sourceCompany, auth_user_id: actor.legacyUserId, status: 'active', email: 'customer@example.invalid' }]
          : table === 'wa_flow_sesiones'
          ? [{ hilo_id: thread, cita_id: externalId, estado: 'completada', resultado: { empresa_id: sourceCompany, cliente_id: actor.legacyClientId } }]
          : table === 'inbox_adjuntos' ? [before, after, third, fourth]
          : table === 'citas_wa_attachment_spool' ? (spoolEnabled ? [{ id: 17, operation: 'insert', attachment_id: afterId, message_id: message, thread_id: thread }] : [])
          : table === 'cita_solicitudes' ? [{ id: externalId, empresa_id: sourceCompany, requester_kind: 'customer', requester_id: actor.legacyClientId,
              context: { fotos: lateListed ? [after, third, fourth].map((file) => ({ nombre: file.nombre, tipo: file.tipo, ruta: file.blob_path })) : [] } }] : [];
        const get = (row: Record<string, unknown>, key: string) => key.split('.').reduce<unknown>((v, part) =>
          typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[part] : undefined, row);
        return { data: rows.filter((row) => filters.every(([key, value]) => get(row, key) === value)), error: null };
      } };
  }, rpc(name: string) { return { async abortSignal() {
    expect(name).toBe('citas_wa_resolve_attachment');
    return { data: spoolEnabled ? [{ attachment_id: afterId, message_id: message, thread_id: thread, request_id: externalId,
      legacy_company_id: spoolCompany, legacy_client_id: actor.legacyClientId }] : [], error: null };
  } }; } } as unknown as SupabaseClient;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id,email) VALUES (${staff}, ${`${staff}@synthetic.invalid`})`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${staff},${f.companyId},'employee'), (${USER},${f.companyId},'customer')`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id,"customerId","companyId",active) VALUES (${USER},${f.customerId},${f.companyId},true)`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${f.companyId},${f.customerId},${actor.legacyCompanyId}::uuid,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId","customerId","userId","legacyCompanyId","legacyUserId","legacyClientId","createdBy")
        VALUES (${f.companyId},${f.customerId},${USER},${actor.legacyCompanyId}::uuid,${actor.legacyUserId}::uuid,${actor.legacyClientId}::uuid,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${typeId},'Service','Service',${f.companyId},${USER})`.execute(trx);
    });
    const created = await createLegacyCustomerVisitRequest(db, actor, { visitTypeId: typeId, customerLocationId: null,
      locationDraft: { name: 'Site', address: 'Street', timezone: 'UTC' }, customerContactId: null, salesOrderId: null, quoteId: null,
      description: 'Service', sourceRef: 'whatsapp', idempotencyKey: `${f.prefix}-synthetic-attachment-request`,
      context: { canal: 'whatsapp', hilo_id: thread, fotos: [{ nombre: before.nombre, tipo: before.tipo, ruta: before.blob_path }] },
      preferredWindows: [{ startsAt: '2099-01-05T09:00:00Z', endsAt: '2099-01-05T10:00:00Z', timezone: 'UTC', rank: 1 }] });
    if (!created.ok) throw new Error('synthetic request missing');
    externalId = created.id;
    const request = (await sql<{ id: string }>`SELECT "requestId" AS id FROM "serviceVisitLegacyRequest" WHERE "companyId"=${f.companyId} AND "externalRequestId"=${externalId}::uuid`.execute(db)).rows[0].id;
    const input = { requestId: request, threadId: thread, attachmentId: beforeId };
    sourceCompany = crypto.randomUUID();
    expect(await observeLegacyVisitAttachment(ctx, source, input)).toMatchObject({ ok: false });
    sourceCompany = actor.legacyCompanyId;
    expect(await observeLegacyVisitAttachment(ctx, source, { ...input, threadId: crypto.randomUUID() })).toMatchObject({ ok: false });
    const [first, replay] = await Promise.all([observeLegacyVisitAttachment(ctx, source, input), observeLegacyVisitAttachment(ctx, source, input)]);
    expect(first.ok).toBe(true);
    expect(replay).toEqual(first);
    expect(await observeLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId })).toMatchObject({ ok: false, reason: 'unreconciled' });
    spoolEnabled = true;
    spoolCompany = crypto.randomUUID();
    expect(await observeLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId })).toMatchObject({ ok: false, reason: 'unreconciled' });
    spoolCompany = actor.legacyCompanyId;
    const resumed = await observeLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId });
    expect(resumed.ok).toBe(true);
    expect(await observeLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId })).toEqual(resumed);
    lateListed = true;
    expect((await observeLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId })).ok).toBe(true);
    const rows = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitSourceAttachment" WHERE "companyId"=${f.companyId} AND "requestId"=${request}`.execute(db);
    expect(rows.rows[0].count).toBe('2');
    expect((await sql`SELECT id FROM "serviceVisitRequestAttachmentSeal" WHERE "companyId"=${f.companyId} AND "requestId"=${request}`.execute(db)).rows).toHaveLength(0);
    let reads = 0;
    const fetchBlob: typeof fetch = async (url, options) => {
      reads += 1;
      expect(new URL(String(url)).hostname).toBe('blob.invalid');
      expect(new Headers(options?.headers).get('authorization')).toBe('Bearer synthetic-token');
      return new Response(new Uint8Array([1, 2, 3]));
    };
    const options = { enabled: true, hostname: 'blob.invalid', token: 'synthetic-token', fetch: fetchBlob };
    expect(await copyObservedLegacyVisitAttachment(ctx, source, input, { ...options, enabled: false })).toMatchObject({ ok: false, reason: 'unconfigured' });
    expect(await copyObservedLegacyVisitAttachment(ctx, source, input, { ...options, hostname: 'other.invalid' })).toMatchObject({ ok: false });
    expect(reads).toBe(0);
    const copied = await copyObservedLegacyVisitAttachment(ctx, source, input, options);
    expect(copied.ok).toBe(true);
    expect(await copyObservedLegacyVisitAttachment(ctx, source, input, options)).toEqual(copied);
    expect((await copyObservedLegacyVisitAttachment(ctx, source, { ...input, attachmentId: afterId }, options)).ok).toBe(true);
    const receipts = await sql<{ objectKey: string; bytes: string; sha256: string }>`SELECT "objectKey", bytes::text, sha256 FROM "serviceVisitSourceAttachmentCopy" WHERE "companyId"=${f.companyId} AND "requestId"=${request} ORDER BY "createdAt"`.execute(db);
    expect(receipts.rows).toHaveLength(2);
    expect(receipts.rows[0].objectKey).toMatch(new RegExp(`^${f.companyId}/service-visit-request/`));
    expect(receipts.rows[0].bytes).toBe('3');
    expect(receipts.rows[0].sha256).toMatch(/^[a-f0-9]{64}$/);
    const other = { ...actor, legacyClientId: crypto.randomUUID(), legacyUserId: crypto.randomUUID() };
    await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId","customerId","userId","legacyCompanyId","legacyUserId","legacyClientId","createdBy")
      VALUES (${f.companyId},${f.customerId},${USER},${other.legacyCompanyId}::uuid,${other.legacyUserId}::uuid,${other.legacyClientId}::uuid,${USER})`.execute(db);
    const copies = (await sql`SELECT id, "companyId", "requestId", "sourceAttachmentId", "objectKey", sha256, bytes::int FROM "serviceVisitSourceAttachmentCopy" WHERE "companyId"=${f.companyId}`.execute(db)).rows;
    const observedFiles = (await sql`SELECT id, "companyId", "requestId", "mediaType" FROM "serviceVisitSourceAttachment" WHERE "companyId"=${f.companyId}`.execute(db)).rows;
    const carbon = { storage: fakeStorage, from(table: string) {
      const filters: [string, unknown][] = [];
      return { select() { return this; }, eq(key: string, value: unknown) { filters.push([key, value]); return this; },
        async maybeSingle() { const list = table === 'serviceVisitSourceAttachmentCopy' ? copies : observedFiles;
          return { data: list.find((row) => filters.every(([key, value]) => (row as Record<string, unknown>)[key] === value)) ?? null, error: null }; } };
    } } as unknown as SupabaseClient;
    const requested = { requestId: externalId, attachmentId: beforeId };
    expect((await readLegacyCustomerVisitAttachment(db, carbon, actor, requested))?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(await readLegacyCustomerVisitAttachment(db, carbon, other, requested)).toBeNull();
    expect(await readLegacyCustomerVisitAttachment(db, carbon, { ...actor, companyId: 'other-company' }, requested)).toBeNull();
    objects.set(receipts.rows[0].objectKey, new Uint8Array([9, 9, 9]));
    expect(await copyObservedLegacyVisitAttachment(ctx, source, input, options)).toMatchObject({ ok: false });
    expect(await sealInitialWhatsappVisitAttachments(ctx, source, { requestId: request })).toMatchObject({ ok: false, reason: 'unreconciled' });
    objects.set(receipts.rows[0].objectKey, new Uint8Array([1, 2, 3]));
    const seal = await sealInitialWhatsappVisitAttachments(ctx, source, { requestId: request });
    expect(seal.ok).toBe(true);
    expect(await sealInitialWhatsappVisitAttachments(ctx, source, { requestId: request })).toEqual(seal);
    const sealedRows = await sql<{ attachments: { filename: string }[] }>`SELECT attachments FROM "serviceVisitRequestAttachmentSeal" WHERE "companyId"=${f.companyId} AND "requestId"=${request}`.execute(db);
    expect(sealedRows.rows[0].attachments.map((file) => file.filename)).toEqual(['before.jpg']);
    const brand = { companyName: 'Synthetic', legalName: 'Synthetic SA', legalAddress: 'Street', logoUrl: 'https://example.invalid/logo.png',
      portalUrl: 'https://example.invalid/portal', supportEmail: 'help@example.invalid', buttonColor: '#103e78', buttonTextColor: '#ffffff' };
    const template = { subject: 'Solicitud recibida', heading: 'Acuse', preheader: 'Revisamos tu solicitud y te escribimos para confirmar.',
      body: 'Revisamos tu solicitud.', typeLabel: 'Tipo', siteLabel: 'Proyecto', windowsLabel: 'Horarios', buttonLabel: 'Ver solicitud',
      fallbackLabel: 'Abre este enlace:', helpText: 'Para ayuda:', reasonText: 'Recibes este correo por tu solicitud.' };
    const domainId = '20000000-0000-4000-8000-000000000001';
    await sql`INSERT INTO integration (id,jsonschema) VALUES ('email','{"type":"object"}'::json) ON CONFLICT (id) DO NOTHING`.execute(db);
    await sql`INSERT INTO "companyIntegration" (id,"companyId",active,metadata) VALUES ('email',${f.companyId},true,${JSON.stringify({ provider: 'resend', fromEmail: 'sender@example.invalid', resendDomainId: domainId })}::json)`.execute(db);
    await sql`SELECT public.upsert_integration_secret(${f.companyId},'email','{"apiKey":"synthetic"}'::jsonb)`.execute(db);
    await sql`INSERT INTO "serviceVisitEmailPublication" ("companyId","eventType","sourcePublicationId","sourceVersion","approvedBy","verifiedBy","verifiedAt",identity,template)
      VALUES (${f.companyId},'submitted',${crypto.randomUUID()}::uuid,'v1',${USER},${USER},now(),${JSON.stringify(brand)}::jsonb,${JSON.stringify(template)}::jsonb)`.execute(db);
    await stageServiceVisitDeliveries(db, f.companyId);
    const attempt = (await sql<{ id: string }>`SELECT a.id FROM "serviceVisitRequestDeliveryAttempt" a JOIN "serviceVisitRequestDelivery" d ON d.id=a."deliveryId" AND d."companyId"=a."companyId"
      JOIN "serviceVisitRequestEvent" e ON e.id=d."eventId" AND e."companyId"=d."companyId" WHERE a."companyId"=${f.companyId} AND e."requestId"=${request} AND d."recipientType"='customer' AND a.channel='email'`.execute(db)).rows[0].id;
    let sentBody: Record<string, unknown> | undefined;
    const provider: typeof fetch = async (url, init) => {
      if (String(url).endsWith(`/domains/${domainId}`)) return Response.json({ object: 'domain', id: domainId, name: 'example.invalid', status: 'verified', capabilities: { sending: 'enabled' } });
      expect(String(url)).toBe('https://api.resend.com/emails'); sentBody = JSON.parse(init?.body as string);
      return Response.json({ id: '30000000-0000-4000-8000-000000000001' });
    };
    expect(await consumeServiceVisitAcknowledgment(db, source, { companyId: f.companyId, attemptId: attempt, expectedVersion: 0 },
      { enabled: true, fetch: provider, carbonStorage: carbon })).toEqual({ status: 'delivered' });
    expect(sentBody?.attachments).toEqual([{ filename: 'before.jpg', content_type: 'image/jpeg', content: 'AQID' }]);
    const envelope = await sql<{ manifest: unknown[] }>`SELECT "attachmentManifest" AS manifest FROM "serviceVisitRequestDeliveryEnvelope" WHERE "companyId"=${f.companyId} AND "attemptId"=${attempt}`.execute(db);
    expect(envelope.rows[0].manifest).toHaveLength(1);
    const thirdInput = { ...input, attachmentId: third.id };
    const thirdObservation = await observeLegacyVisitAttachment(ctx, source, thirdInput);
    if (!thirdObservation.ok) throw new Error('observation missing');
    failDownload = true;
    expect(await copyObservedLegacyVisitAttachment(ctx, source, thirdInput, options)).toMatchObject({ ok: false });
    const digest = createHash('sha256').update(new Uint8Array([1, 2, 3])).digest('hex');
    const cleanup = { requestId: request, observationId: thirdObservation.id, sha256: digest };
    const orphanKey = `${f.companyId}/service-visit-request/${request}/${thirdObservation.id}/${digest}`;
    expect(objects.has(orphanKey)).toBe(true);
    expect(await removeOrphanVisitAttachmentCopy(ctx, cleanup)).toMatchObject({ ok: false });
    expect((await removeOrphanVisitAttachmentCopy(ctx, cleanup, true)).ok).toBe(true);
    expect(objects.has(orphanKey)).toBe(false);
    expect((await copyObservedLegacyVisitAttachment(ctx, source, thirdInput, options)).ok).toBe(true);
    expect(await removeOrphanVisitAttachmentCopy(ctx, cleanup, true)).toMatchObject({ ok: false, reason: 'referenced' });
    const fourthInput = { ...input, attachmentId: fourth.id };
    failDownload = true;
    expect(await copyObservedLegacyVisitAttachment(ctx, source, fourthInput, options)).toMatchObject({ ok: false });
    expect((await copyObservedLegacyVisitAttachment(ctx, source, fourthInput, options)).ok).toBe(true);
    await expect(sql`INSERT INTO "serviceVisitRequestAttachmentSeal" ("companyId", "customerId", "requestId", "eventId", "legacyCompanyId", "legacyClientId", "externalRequestId", "sourceRevision", attachments, "verifiedBy", "verifiedAt")
      SELECT ${f.companyId}, ${f.customerId}, e."requestId", e.id, ${actor.legacyCompanyId}::uuid, ${actor.legacyClientId}::uuid, ${externalId}::uuid, 'fake', '[]'::jsonb, ${USER}, now()
      FROM "serviceVisitRequestEvent" e WHERE e."companyId"=${f.companyId} AND e."requestId"=${request} AND e."eventType"='submitted'`.execute(db)).rejects.toThrow(/VISIT_ATTACHMENT_SET_INCOMPLETE/);
  } finally { await db.destroy(); await f.cleanup(); await f.db.destroy(); }
});
