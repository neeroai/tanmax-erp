// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { observeLegacyRequestInventory } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("request inventory requires current tenant permission and reports identity links only", async () => {
  const f = await alwaysPostFixture();
  const staff = crypto.randomUUID(), company = crypto.randomUUID(), request = crypto.randomUUID();
  let reads = 0;
  const legacy = { from() { reads++; return { select() { return this; }, eq() { return this; }, order() { return this; },
    async range() { return { data: [{ id: request, empresa_id: company, status: "submitted", request_kind: "initial",
      booking_id: null, cita_id: null, version: 0, submitted_at: "2026-12-01T00:00:00Z", windows: [], windowCount: [{ count: 0 }] }], count: 1, error: null }; }
  }; } } as unknown as SupabaseClient;
  const ctx = { actor: { type: "user", userId: staff, role: "employee" }, company: { id: f.companyId },
    asSystem: { pg: f.db }, can: () => true } as unknown as ServiceContext;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "user" (id,email) VALUES (${staff},${`${staff}@synthetic.invalid`})`.execute(trx);
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-type`},'Type',${f.companyId})`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${staff},${f.companyId},${`${f.prefix}-type`},true)`.execute(trx);
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${staff},${f.companyId},'employee')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId","customerId","legacyCompanyId","createdBy") VALUES (${f.companyId},${f.customerId},${company}::uuid,${USER})`.execute(trx);
    });
    expect(await observeLegacyRequestInventory(ctx, legacy, { legacyCompanyId: company })).toEqual({ ok: false, reason: "forbidden" });
    expect(reads).toBe(0);
    await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy") VALUES (${f.companyId},${staff},'Settings','settings.integrations','Edit',${USER})`.execute(f.db);
    const initial = await observeLegacyRequestInventory(ctx, legacy, { legacyCompanyId: company });
    expect(initial.ok && initial.requests[0]?.hasCarbonIdentity).toBe(false);
    expect(initial.ok && initial.coverageProven).toBe(false);
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-visit-type`},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitRequest" (id,"companyId","customerId","visitTypeId",source,"requesterType","requesterId",description,"idempotencyKey","requestPayload","createdBy") VALUES (${`${f.prefix}-request`},${f.companyId},${f.customerId},${`${f.prefix}-visit-type`},'customer','customer','synthetic','Service','key','{}'::jsonb,${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId","requestId","externalRequestId","createdBy") VALUES (${f.companyId},${`${f.prefix}-request`},${request}::uuid,${USER})`.execute(trx);
    });
    const mapped = await observeLegacyRequestInventory(ctx, legacy, { legacyCompanyId: company });
    expect(mapped.ok && mapped.requests[0]?.hasCarbonIdentity).toBe(true);
    expect(await observeLegacyRequestInventory({ ...ctx, company: { ...ctx.company, id: crypto.randomUUID() } }, legacy, { legacyCompanyId: company })).toEqual({ ok: false, reason: "forbidden" });
    await sql`DELETE FROM permission WHERE "companyId"=${f.companyId} AND "userId"=${staff} AND page='settings.integrations'`.execute(f.db);
    expect(await observeLegacyRequestInventory(ctx, legacy, { legacyCompanyId: company })).toEqual({ ok: false, reason: "forbidden" });
    expect(reads).toBe(2);
  } finally { await f.cleanup(); }
});
