// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { once } from "node:events";
import { createServer } from "node:http";
import { createClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { consumeTechnicianAccess, issueTechnicianAccess } from "../../app/modules/service/service.service";
import { deactivateLegacyTechnicianIdentity } from "../../app/modules/service/service.service";
import { hashTechnicianAccessToken } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

databaseTest("technician access issues one phone-bound link and consumes it once", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 4 });
  const admin = crypto.randomUUID(), technician = crypto.randomUUID(), adminSource = crypto.randomUUID(), technicianSource = crypto.randomUUID();
  const identityId = `${f.prefix}-identity`, phone = "+525500000001";
  const sources = [
    { id: adminSource, auth_user_id: admin, role: "admin", active: true, whatsapp: null as string | null },
    { id: technicianSource, auth_user_id: technician, role: "tecnico", active: true, whatsapp: phone as string | null }
  ];
  let hiddenDuplicate = false;
  let duplicateTargetAuth = false;
  let authExists = true;
  let authBanned = false;
  const source = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/auth/v1/admin/users/")) {
      response.setHeader("content-type", "application/json");
      if (!authExists) { response.statusCode = 404; response.end(JSON.stringify({ message: "Not found" })); return; }
      response.end(JSON.stringify({ id: technician, email: "technician@synthetic.invalid", aud: "authenticated", role: "authenticated",
        app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z", ...(authBanned ? { banned_until: "2099-01-01T00:00:00Z" } : {}) }));
      return;
    }
    const key = url.searchParams.has("auth_user_id") ? "auth_user_id" : "id";
    const value = url.searchParams.get(key)?.replace(/^eq\./, "") ?? "";
    const rows = sources.filter((row) => row[key] === value);
    const count = (hiddenDuplicate || (duplicateTargetAuth && key === "auth_user_id" && value === technician)) && rows.length ? 2 : rows.length;
    response.setHeader("content-type", "application/json");
    response.setHeader("content-range", count ? `0-0/${count}` : "*/0");
    response.end(JSON.stringify(rows.slice(0, 1)));
  });
  source.listen(0, "127.0.0.1");
  await once(source, "listening");
  const address = source.address();
  if (!address || typeof address === "string") throw new Error("Synthetic source listener missing");
  const legacy = createClient(`http://127.0.0.1:${address.port}`, "synthetic-key", { auth: { persistSession: false, autoRefreshToken: false } });
  const ctx = { actor: { type: "user", role: "employee", userId: admin }, auditUserId: admin,
    company: { id: f.companyId }, asSystem: { pg: db }, can: () => true } as unknown as ServiceContext;
  const input = { identityId }, policy = { enabled: true, lifetimeSeconds: 3600 };
  try {
    await seed(f, async (trx) => {
      await sql`SET LOCAL session_replication_role=replica`.execute(trx);
      for (const id of [admin, technician]) await sql`INSERT INTO "user" (id,email) VALUES (${id},${`${id}@synthetic.invalid`})`.execute(trx);
      await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (${`${f.prefix}-admin`},'Admin',${f.companyId},'Admin'),(${`${f.prefix}-tech`},'Tech',${f.companyId},NULL)`.execute(trx);
      await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${admin},${f.companyId},${`${f.prefix}-admin`},true),(${technician},${f.companyId},${`${f.prefix}-tech`},true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${admin},${f.companyId},'employee'),(${technician},${f.companyId},'employee')`.execute(trx);
      await sql`SET LOCAL session_replication_role=origin`.execute(trx);
      await sql`INSERT INTO "serviceVisitTechnicianIdentity" (id,"companyId","employeeId","legacyBackofficeUserId","legacyAuthUserId","createdBy")
        VALUES (${identityId},${f.companyId},${technician},${technicianSource}::uuid,${technician}::uuid,${admin})`.execute(trx);
    });
    expect(await issueTechnicianAccess(ctx, legacy, input)).toEqual({ ok: false, reason: "unavailable" });
    expect(await issueTechnicianAccess(ctx, legacy, input, { enabled: true })).toEqual({ ok: false, reason: "unavailable" });
    expect(await issueTechnicianAccess({ ...ctx, can: () => false }, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    expect(await issueTechnicianAccess({ ...ctx, company: { ...ctx.company, id: other.companyId } }, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    sources[0].role = "executive";
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    sources[0].role = "admin";
    sources[1].active = false;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    sources[1].active = true;
    authExists = false;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    authExists = true;
    authBanned = true;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    authBanned = false;
    hiddenDuplicate = true;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    hiddenDuplicate = false;
    duplicateTargetAuth = true;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    duplicateTargetAuth = false;
    sources[1].whatsapp = null;
    expect(await issueTechnicianAccess(ctx, legacy, input, policy)).toEqual({ ok: false, reason: "forbidden" });
    sources[1].whatsapp = phone;
    const [a, b] = await Promise.all([issueTechnicianAccess(ctx, legacy, input, policy), issueTechnicianAccess(ctx, legacy, input, policy)]);
    if (!a.ok || !b.ok) throw new Error("Synthetic link issue failed");
    const open = await sql<{ tokenHash: string; total: string; revoked: string }>`SELECT "tokenHash",
      (SELECT count(*)::text FROM "serviceVisitTechnicianAccess" WHERE "identityId"=${identityId} AND "companyId"=${f.companyId}) AS total,
      (SELECT count(*)::text FROM "serviceVisitTechnicianAccess" WHERE "identityId"=${identityId} AND "companyId"=${f.companyId} AND "revokedAt" IS NOT NULL) AS revoked
      FROM "serviceVisitTechnicianAccess" WHERE "identityId"=${identityId} AND "companyId"=${f.companyId} AND "consumedAt" IS NULL AND "revokedAt" IS NULL`.execute(db);
    expect(open.rows).toHaveLength(1);
    expect(open.rows[0]).toMatchObject({ total: "2", revoked: "1" });
    const active = hashTechnicianAccessToken(a.token) === open.rows[0].tokenHash ? a : b;
    const old = active === a ? b : a;
    expect(open.rows[0].tokenHash).not.toBe(active.token);
    expect(await consumeTechnicianAccess(db, legacy, active.token)).toEqual({ ok: false, reason: "unavailable" });
    expect(await consumeTechnicianAccess(db, legacy, old.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    authExists = false;
    expect(await consumeTechnicianAccess(db, legacy, active.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    authExists = true;
    authBanned = true;
    expect(await consumeTechnicianAccess(db, legacy, active.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    authBanned = false;
    duplicateTargetAuth = true;
    expect(await consumeTechnicianAccess(db, legacy, active.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    duplicateTargetAuth = false;
    sources[1].whatsapp = "+525500000002";
    expect(await consumeTechnicianAccess(db, legacy, active.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    sources[1].whatsapp = phone;
    await sql`UPDATE "user" SET active=false WHERE id=${technician}`.execute(db);
    expect(await consumeTechnicianAccess(db, legacy, active.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    await sql`UPDATE "user" SET active=true WHERE id=${technician}`.execute(db);
    const blocker = await connectLocalTestDatabase(), consumer = await connectLocalTestDatabase();
    let release!: () => void, locked!: () => void;
    const unlocked = new Promise<void>((resolve) => { release = resolve; });
    const held = new Promise<void>((resolve) => { locked = resolve; });
    let holding: Promise<void> | undefined, consuming: ReturnType<typeof consumeTechnicianAccess> | undefined;
    let finished = false;
    try {
      const blockerPid = await backendPid(blocker), consumerPid = await backendPid(consumer);
      holding = blocker.transaction().execute(async (trx) => {
        await sql`UPDATE "user" SET active=false WHERE id=${technician}`.execute(trx);
        locked();
        await unlocked;
      });
      void holding.catch(() => undefined);
      await Promise.race([held, holding]);
      consuming = consumeTechnicianAccess(consumer, legacy, active.token, { enabled: true });
      void consuming.then(() => { finished = true; }, () => { finished = true; });
      await waitUntilBlocked(f.db, blockerPid, consumerPid, () => finished);
      expect(finished).toBe(false);
      release();
      await holding;
      expect(await consuming).toEqual({ ok: false, reason: "unauthorized" });
    } finally {
      release();
      await holding?.catch(() => undefined);
      await consuming?.catch(() => undefined);
      await blocker.destroy();
      await consumer.destroy();
    }
    await sql`UPDATE "user" SET active=true WHERE id=${technician}`.execute(db);
    const attempts = await Promise.all([consumeTechnicianAccess(db, legacy, active.token, { enabled: true }), consumeTechnicianAccess(db, legacy, active.token, { enabled: true })]);
    expect(attempts.filter((item) => item.ok)).toEqual([{ ok: true, companyId: f.companyId, userId: technician }]);
    expect(attempts.filter((item) => !item.ok)).toEqual([{ ok: false, reason: "unauthorized" }]);
    const events = await sql<{ issued: string; revoked: string; consumed: string }>`SELECT
      count(*) FILTER (WHERE "eventType"='link_issued')::text AS issued,
      count(*) FILTER (WHERE "eventType"='link_revoked')::text AS revoked,
      count(*) FILTER (WHERE "eventType"='link_consumed')::text AS consumed
      FROM "serviceVisitTechnicianIdentityEvent" WHERE "companyId"=${f.companyId} AND "identityId"=${identityId}`.execute(db);
    expect(events.rows).toEqual([{ issued: "2", revoked: "1", consumed: "1" }]);
    const expiring = await issueTechnicianAccess(ctx, legacy, input, { enabled: true, lifetimeSeconds: 1 });
    if (!expiring.ok) throw new Error("Synthetic expiry issue failed");
    await sql`SELECT pg_sleep(1.1)`.execute(db);
    expect(await consumeTechnicianAccess(db, legacy, expiring.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    const again = await issueTechnicianAccess(ctx, legacy, input, policy);
    if (!again.ok) throw new Error("Synthetic reissue failed");
    const [issued, revoked] = await Promise.all([issueTechnicianAccess(ctx, legacy, input, policy), deactivateLegacyTechnicianIdentity(ctx, legacy, input)]);
    expect(revoked).toMatchObject({ ok: true, deactivated: true });
    if (issued.ok) expect(await consumeTechnicianAccess(db, legacy, issued.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    expect(await consumeTechnicianAccess(db, legacy, again.token, { enabled: true })).toEqual({ ok: false, reason: "unauthorized" });
    const state = await sql<{ active: boolean; open: string }>`SELECT i.active,
      (SELECT count(*)::text FROM "serviceVisitTechnicianAccess" a WHERE a."identityId"=i.id AND a."companyId"=i."companyId" AND a."consumedAt" IS NULL AND a."revokedAt" IS NULL) AS open
      FROM "serviceVisitTechnicianIdentity" i WHERE i.id=${identityId} AND i."companyId"=${f.companyId}`.execute(db);
    expect(state.rows).toEqual([{ active: false, open: "0" }]);
  } finally { source.close(); await once(source, "close"); await db.destroy(); await other.cleanup(); await f.cleanup(); }
});
