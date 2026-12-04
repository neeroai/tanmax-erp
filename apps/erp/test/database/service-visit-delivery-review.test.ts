// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext, type ServiceContext } from "@carbon/api/service-fn.server";
import { admits, claimsFor } from "@carbon/database/access";
import { sql } from "kysely";
import { expect } from "vitest";
import { stageServiceVisitDeliveries } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-delivery-stage";
import { recoverVisitDeliveryAttempts } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-delivery-recovery";
import { listServiceVisitDeliveryReview, reviewServiceVisitDeliveryAttempt } from "../../app/modules/service/service.service";
import { getServiceVisitDeliveryReviews, reviewServiceVisitDelivery } from "../../app/modules/service/service.server";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("delivery staging isolates companies and never retries blocked channels", async () => {
  const first = await alwaysPostFixture();
  const second = await alwaysPostFixture();
  const workers = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID();
  try {
    for (const f of [first, second]) {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${`${f.prefix}-type`}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisitRequest"
          (id, "companyId", "customerId", "visitTypeId", source, "requesterType", "requesterId", description, "idempotencyKey", "requestPayload", "createdBy")
          VALUES (${`${f.prefix}-request`}, ${f.companyId}, ${f.customerId}, ${`${f.prefix}-type`}, 'customer', 'customer', 'legacy-client', 'Service', 'key', '{}'::jsonb, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisitRequestCommand"
          (id, "companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
          VALUES (${`${f.prefix}-command`}, ${f.companyId}, ${`${f.prefix}-request`}, 'customer', 'legacy-client', 'submit', 'key', '{}'::jsonb, '{}'::jsonb, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisitRequestEvent"
          (id, "companyId", "requestId", "commandId", "eventType", "toStatus", version, "createdBy")
          VALUES (${`${f.prefix}-event`}, ${f.companyId}, ${`${f.prefix}-request`}, ${`${f.prefix}-command`}, 'submitted', 'submitted', 0, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisitRequestDelivery"
          ("companyId", "eventId", "recipientType", "recipientId", "createdBy") VALUES
          (${f.companyId}, ${`${f.prefix}-event`}, 'customer', 'legacy-client', ${USER}),
          (${f.companyId}, ${`${f.prefix}-event`}, 'internal', 'citas_operations', ${USER})`.execute(trx);
      });
    }
    await seed(first, async (trx) => {
      await sql`INSERT INTO "user" (id, email) VALUES (${staff}, ${`${staff}@identity.invalid`})`.execute(trx);
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${first.prefix}-type-employee`}, 'Type', ${first.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active)
        VALUES (${staff}, ${first.companyId}, ${`${first.prefix}-type-employee`}, true)`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${staff}, ${first.companyId}, 'employee')`.execute(trx);
      await sql`INSERT INTO permission ("companyId", "userId", module, page, level, "createdBy")
        VALUES (${first.companyId}, ${staff}, 'Service', 'service.visits', 'View', ${USER})`.execute(trx);
    });
    await Promise.all([
      stageServiceVisitDeliveries(workers, first.companyId),
      stageServiceVisitDeliveries(workers, first.companyId)
    ]);
    await stageServiceVisitDeliveries(workers, first.companyId);
    await sql`DELETE FROM "serviceVisitRequestDeliveryAttempt"
      WHERE "companyId" = ${first.companyId} AND channel = 'whatsapp'`.execute(first.db);
    await stageServiceVisitDeliveries(workers, first.companyId);
    const staged = await sql<{ recipientType: string; channel: string; status: string; attempted: boolean; reason: string }>`
      SELECT d."recipientType", a.channel, a.status, a."attemptedAt" IS NOT NULL AS attempted, a."reviewReason" AS reason
      FROM "serviceVisitRequestDeliveryAttempt" a
      JOIN "serviceVisitRequestDelivery" d ON d.id = a."deliveryId" AND d."companyId" = a."companyId"
      WHERE a."companyId" = ${first.companyId} ORDER BY d."recipientType", a.channel`.execute(first.db);
    expect(staged.rows).toEqual([
      { recipientType: 'customer', channel: 'email', status: 'blocked', attempted: false, reason: 'legacy_recipient_and_company_transport_unconfigured' },
      { recipientType: 'customer', channel: 'whatsapp', status: 'blocked', attempted: false, reason: 'legacy_recipient_and_company_transport_unconfigured' },
      { recipientType: 'internal', channel: 'email', status: 'blocked', attempted: false, reason: 'operations_recipient_and_company_transport_unconfigured' }
    ]);
    const permissions = claimsFor({ role: 'employee', admin: false, grants: [
      { subject: 'person', module: 'Service', page: 'service.visits', level: 'View' }
    ] }, first.companyId).permissions;
    const actor = { type: 'user' as const, userId: staff, role: 'employee' as const, permissions };
    const ctx = { actor, company: { id: first.companyId }, asSystem: { pg: first.db },
      can: (gate: Parameters<typeof admits>[2]) => admits(actor, first.companyId, gate) } as unknown as ServiceContext;
    const review = await listServiceVisitDeliveryReview(ctx);
    expect(new Set(review.ok ? review.rows.map((row) => row.id) : [])).toEqual(
      new Set((await sql<{ id: string }>`SELECT id FROM "serviceVisitRequestDeliveryAttempt" WHERE "companyId" = ${first.companyId}`.execute(first.db)).rows.map((row) => row.id))
    );
    const handles = { company: { id: first.companyId, groupId: first.groupId },
      caller: {} as never, system: () => ({} as never), pg: () => workers,
      kv: () => { throw new Error('The review does not use Redis'); } };
    const viewerContext = createServiceContext({ ...handles, actor });
    const servicePage = await getServiceVisitDeliveryReviews(viewerContext, { limit: 2, cursor: null });
    expect(servicePage.error).toBeNull();
    expect(servicePage.data?.rows).toHaveLength(2);
    const viewerDecision = await reviewServiceVisitDelivery(viewerContext,
      { attemptId: 'any', expectedVersion: 0, outcome: 'delivered', note: 'Checked' });
    expect(viewerDecision.error?.category).toBe('forbidden');
    const page1 = await listServiceVisitDeliveryReview(ctx, { limit: 2 });
    if (!page1.ok || !page1.nextCursor) throw new Error('The first review page must have a cursor');
    const page2 = await listServiceVisitDeliveryReview(ctx, { limit: 2, cursor: page1.nextCursor });
    if (!page2.ok) throw new Error('The second review page must be readable');
    expect(page1.rows).toHaveLength(2);
    expect(page2.rows).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();
    expect(new Set([...page1.rows, ...page2.rows].map((row) => row.id))).toEqual(
      new Set(review.ok ? review.rows.map((row) => row.id) : [])
    );
    expect(await listServiceVisitDeliveryReview({ ...ctx, company: { ...ctx.company, id: second.companyId } }))
      .toEqual({ ok: false, reason: 'forbidden' });
    await sql`UPDATE permission SET level = 'Edit' WHERE "companyId" = ${first.companyId} AND "userId" = ${staff} AND page = 'service.visits'`.execute(first.db);
    const editPermissions = claimsFor({ role: 'employee', admin: false, grants: [
      { subject: 'person', module: 'Service', page: 'service.visits', level: 'Edit' }
    ] }, first.companyId).permissions;
    const editor = { ...actor, permissions: editPermissions };
    const editorCtx = { ...ctx, actor: editor, asSystem: { ...ctx.asSystem, pg: workers },
      can: (gate: Parameters<typeof admits>[2]) => admits(editor, first.companyId, gate) } as ServiceContext;
    const attemptId = staged.rows.length && review.ok ? review.rows[0].id : '';
    expect(await reviewServiceVisitDeliveryAttempt(editorCtx, { attemptId, expectedVersion: 0, outcome: 'not_sent', note: '  ' }))
      .toEqual({ ok: false, reason: 'validation' });
    expect(await reviewServiceVisitDeliveryAttempt(editorCtx, { attemptId, expectedVersion: 0, outcome: 'not_sent', note: 'Checked' }))
      .toEqual({ ok: false, reason: 'conflict' });
    const freshId = review.ok ? review.rows.find((row) => row.id !== attemptId)?.id : undefined;
    if (!freshId) throw new Error('The fresh notice is missing');
    await sql`UPDATE "serviceVisitRequestDeliveryAttempt" SET status = 'attempting', "attemptedAt" = now() - interval '30 seconds'
      WHERE id = ${attemptId} AND "companyId" = ${first.companyId}`.execute(first.db);
    await sql`UPDATE "serviceVisitRequestDeliveryAttempt" SET status = 'attempting', "attemptedAt" = now()
      WHERE id = ${freshId} AND "companyId" = ${first.companyId}`.execute(first.db);
    expect(await recoverVisitDeliveryAttempts(workers, 0, first.companyId)).toBe(0);
    const recovered = await Promise.all([
      recoverVisitDeliveryAttempts(workers, 10, first.companyId),
      recoverVisitDeliveryAttempts(workers, 10, first.companyId)
    ]);
    expect(recovered.sort()).toEqual([0, 1]);
    const freshness = await sql<{ id: string; status: string; version: number }>`SELECT id, status, version
      FROM "serviceVisitRequestDeliveryAttempt" WHERE "companyId" = ${first.companyId} AND id IN (${attemptId}, ${freshId})`.execute(first.db);
    expect(freshness.rows.find((row) => row.id === attemptId)).toEqual({ id: attemptId, status: 'uncertain', version: 1 });
    expect(freshness.rows.find((row) => row.id === freshId)).toEqual({ id: freshId, status: 'attempting', version: 0 });
    expect(await reviewServiceVisitDeliveryAttempt({ ...editorCtx, company: { ...editorCtx.company, id: second.companyId } },
      { attemptId, expectedVersion: 1, outcome: 'not_sent', note: 'Checked' })).toEqual({ ok: false, reason: 'forbidden' });
    const decisions = await Promise.all([
      reviewServiceVisitDeliveryAttempt(editorCtx, { attemptId, expectedVersion: 1, outcome: 'delivered', note: 'Confirmed with provider' }),
      reviewServiceVisitDeliveryAttempt(editorCtx, { attemptId, expectedVersion: 1, outcome: 'not_sent', note: 'Confirmed with provider' })
    ]);
    expect(decisions.filter((decision) => decision.ok)).toHaveLength(1);
    expect(decisions.filter((decision) => !decision.ok)).toEqual([{ ok: false, reason: 'conflict' }]);
    const resolution = await sql<{ status: string; version: number; reviewer: string; note: string; reviewed: boolean }>`
      SELECT status, version, "reviewedBy" AS reviewer, "reviewNote" AS note, "reviewedAt" IS NOT NULL AS reviewed
      FROM "serviceVisitRequestDeliveryAttempt" WHERE id = ${attemptId} AND "companyId" = ${first.companyId}`.execute(first.db);
    const successful = decisions.find((decision) => decision.ok);
    expect(successful).toEqual({ ok: true, id: attemptId, version: 2 });
    expect(resolution.rows[0]).toMatchObject({ version: 2, reviewer: staff, note: 'Confirmed with provider', reviewed: true });
    expect(['delivered', 'not_sent']).toContain(resolution.rows[0].status);
    const anotherId = review.ok ? review.rows.find((row) => row.id !== attemptId)?.id : undefined;
    if (!anotherId) throw new Error('The second notice is missing');
    await sql`UPDATE "serviceVisitRequestDeliveryAttempt" SET status = 'uncertain', "attemptedAt" = now(), "completedAt" = now()
      WHERE id = ${anotherId} AND "companyId" = ${first.companyId}`.execute(first.db);
    const operatorDecision = await reviewServiceVisitDelivery(createServiceContext({ ...handles, actor: editor }),
      { attemptId: anotherId, expectedVersion: 0, outcome: 'not_sent', note: 'Confirmed with provider' });
    expect(operatorDecision.error).toBeNull();
    expect(operatorDecision.data).toEqual({ id: anotherId, version: 1 });
    await sql`DELETE FROM permission WHERE "companyId" = ${first.companyId} AND "userId" = ${staff} AND page = 'service.visits'`.execute(first.db);
    expect(await listServiceVisitDeliveryReview(ctx)).toEqual({ ok: false, reason: 'forbidden' });
    expect(await reviewServiceVisitDeliveryAttempt(editorCtx, { attemptId, expectedVersion: 2, outcome: 'not_sent', note: 'Checked' }))
      .toEqual({ ok: false, reason: 'forbidden' });
    const untouched = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitRequestDeliveryAttempt" WHERE "companyId" = ${second.companyId}`.execute(second.db);
    expect(untouched.rows).toEqual([{ count: '0' }]);
    const intents = await sql<{ status: string; attempts: number }>`SELECT status, attempts FROM "serviceVisitRequestDelivery" WHERE "companyId" = ${first.companyId} ORDER BY "recipientType"`.execute(first.db);
    expect(intents.rows).toEqual([{ status: 'pending', attempts: 0 }, { status: 'pending', attempts: 0 }]);
  } finally {
    await workers.destroy();
    await first.cleanup();
    await second.cleanup();
  }
});
