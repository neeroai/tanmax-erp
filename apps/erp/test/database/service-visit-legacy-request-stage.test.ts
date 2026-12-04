// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import type { FrozenLegacyRequest } from "../../app/modules/service/service.legacy-frozen-requests";
import { stageFrozenLegacyRequestHistory } from "../../app/modules/service/service.service";
import { inspectOfficeRequestKey, lockOfficeRequestKeys } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("frozen request staging is tenant scoped, idempotent and atomic on conflicting pages", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const staff = crypto.randomUUID(), company = crypto.randomUUID();
  const make = (id: string): FrozenLegacyRequest => ({ id, source: "customer", source_ref: null,
    requester_kind: "customer", requester_id: "synthetic", empresa_id: company, obra_id: crypto.randomUUID(),
    contacto_id: null, pedido_id: null, cotizacion_id: null, tipo_code: "servicio", description: "synthetic",
    context: {}, status: "submitted", cita_id: null, reason: null, idempotency_key: crypto.randomUUID(), version: 0,
    submitted_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", request_kind: "initial",
    booking_id: null, windows: [], events: [] });
  const first = make("11111111-1111-4111-8111-111111111111");
  const second = make("11111111-1111-4111-8111-111111111112");
  let rows = [first], reads = 0;
  const legacy = { rpc() { reads++; return { async abortSignal() { return { error: null,
    data: { total: rows.length, rows, next_after: null, source_fenced: true } }; } }; } } as unknown as SupabaseClient;
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, auditUserId: staff,
    company: { id: f.companyId }, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id,email) VALUES (${staff},${`${staff}@synthetic.invalid`})`.execute(trx);
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-type`},'Type',${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${staff},${f.companyId},${`${f.prefix}-type`},true)`.execute(trx);
      await sql`SET LOCAL session_replication_role=origin`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${staff},${f.companyId},'employee')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${f.companyId},${f.customerId},${company}::uuid,${USER})`.execute(trx);
    });
    const input = { legacyCompanyId: company };
    expect(await stageFrozenLegacyRequestHistory(ctx, legacy, input)).toEqual({ ok: false, reason: "forbidden" });
    expect(reads).toBe(0);
    await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy") VALUES (${f.companyId},${staff},'Settings','settings.integrations','Edit',${USER})`.execute(db);
    const results = await Promise.all([stageFrozenLegacyRequestHistory(ctx, legacy, input), stageFrozenLegacyRequestHistory(ctx, legacy, input)]);
    expect(results).toEqual([{ ok: true, count: 1, coverageProven: false }, { ok: true, count: 1, coverageProven: false }]);
    rows = [{ ...first, description: "conflicting" }, second];
    expect(await stageFrozenLegacyRequestHistory(ctx, legacy, input)).toEqual({ ok: false, reason: "unavailable" });
    const stored = await sql<{ count: string; original: boolean }>`SELECT count(*)::text AS count,
      bool_and(snapshot->>'description'='synthetic') AS original FROM "serviceVisitLegacyRequestSnapshot"
      WHERE "companyId"=${f.companyId} AND "legacyCompanyId"=${company}::uuid`.execute(db);
    expect(stored.rows).toEqual([{ count: "1", original: true }]);
    await expect(sql`UPDATE "serviceVisitLegacyRequestSnapshot" SET snapshot='{}'::jsonb WHERE "companyId"=${f.companyId}`.execute(db)).rejects.toThrow(/VISIT_REQUEST_SNAPSHOT_IMMUTABLE/);
    let visible = -1;
    await expect(db.transaction().execute(async (trx) => {
      await sql`GRANT SELECT ON "serviceVisitLegacyRequestSnapshot" TO authenticated`.execute(trx);
      await sql`SET LOCAL ROLE authenticated`.execute(trx);
      const result = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitLegacyRequestSnapshot"`.execute(trx);
      visible = Number(result.rows[0]?.count);
      throw new Error("rollback synthetic grant");
    })).rejects.toThrow("rollback synthetic grant");
    expect(visible).toBe(0);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL "app.backup_load" = 'on'`.execute(trx);
      await sql`UPDATE "serviceVisitLegacyRequestSnapshot" SET snapshot=snapshot WHERE "companyId"=${f.companyId}`.execute(trx);
    });
    const office = { ...second, source: "backoffice", requester_kind: "backoffice", idempotency_key: `${f.prefix}-historical-office-key` };
    rows = [first, office];
    expect(await stageFrozenLegacyRequestHistory(ctx, legacy, input)).toEqual({ ok: true, count: 2, coverageProven: false });
    const observed = await db.transaction().execute(async (trx) => {
      await lockOfficeRequestKeys(trx, [office.idempotency_key]);
      return inspectOfficeRequestKey(trx, "other-company", "office_cancellation_submit", office.idempotency_key);
    });
    expect(observed).toEqual({ historical: true, competing: false });
    const third = { ...make("11111111-1111-4111-8111-111111111113"), source: "backoffice", requester_kind: "backoffice", idempotency_key: `${f.prefix}-new-office-key` };
    await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-visit-type`},'Service','Service',${f.companyId},${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitRequest" (id,"companyId","customerId","visitTypeId",source,"requesterType","requesterId",description,"idempotencyKey","requestPayload","createdBy")
      VALUES (${`${f.prefix}-request`},${f.companyId},${f.customerId},${`${f.prefix}-visit-type`},'backoffice','backoffice','synthetic','New request',${third.idempotency_key},'{}'::jsonb,${USER})`.execute(db);
    await sql`INSERT INTO "serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${f.companyId},${`${f.prefix}-request`},'employee','synthetic','office_cancellation_submit',${third.idempotency_key},'{}'::jsonb,'{}'::jsonb,${USER})`.execute(db);
    rows = [first, office, third];
    expect(await stageFrozenLegacyRequestHistory(ctx, legacy, input)).toEqual({ ok: false, reason: "unavailable" });
    const afterConflict = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitLegacyRequestSnapshot" WHERE "companyId"=${f.companyId}`.execute(db);
    expect(afterConflict.rows[0].count).toBe("2");
    const customer = { ...make("11111111-1111-4111-8111-111111111114"), idempotency_key: `${f.prefix}-new-customer-key` };
    await sql`INSERT INTO "serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${f.companyId},${`${f.prefix}-request`},'customer','synthetic','submit',${customer.idempotency_key},'{}'::jsonb,'{}'::jsonb,${USER})`.execute(db);
    rows = [first, office, customer];
    expect(await stageFrozenLegacyRequestHistory(ctx, legacy, input)).toEqual({ ok: false, reason: "unavailable" });
    const afterCustomerConflict = await sql<{ count: string }>`SELECT count(*)::text AS count FROM "serviceVisitLegacyRequestSnapshot" WHERE "companyId"=${f.companyId}`.execute(db);
    expect(afterCustomerConflict.rows[0].count).toBe("2");
    expect(await stageFrozenLegacyRequestHistory({ ...ctx, company: { ...ctx.company, id: crypto.randomUUID() } }, legacy, input)).toEqual({ ok: false, reason: "forbidden" });
  } finally { await db.destroy(); await f.cleanup(); }
});
