// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServer } from "node:http";
import { once } from "node:events";
import { createServiceContext, NO_ORIGIN } from "@carbon/api/service-fn.server";
import { redis } from "@carbon/kv";
import { createClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { handleLegacyVisitRequests } from "../../app/utils/legacy-visits-requests.server";
import { legacyVisitClient } from "../../app/utils/legacy-visits-client.server";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("legacy customer HTTP authenticates and preserves scoped idempotency", async () => {
  const f = await alwaysPostFixture();
  const legacyCompanyId = crypto.randomUUID();
  const legacyClientId = crypto.randomUUID();
  const legacyUserId = crypto.randomUUID();
  const typeId = `${f.prefix}-legacy-type`;
  let legacyActive = true;
  let authRequests = 0;
  const server = createServer((request, response) => {
    response.setHeader("content-type", "application/json");
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    if (pathname === "/auth/v1/user") {
      authRequests++;
      if (request.headers.authorization !== "Bearer synthetic-valid-token") {
        response.statusCode = 401;
        response.end(JSON.stringify({ message: "Invalid token" }));
      } else {
        response.end(JSON.stringify({ id: legacyUserId, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }));
      }
      return;
    }
    if (pathname === "/rest/v1/clients") {
      response.setHeader("content-range", legacyActive ? "0-0/1" : "*/0");
      response.end(JSON.stringify(legacyActive ? [{ id: legacyClientId, empresa_id: legacyCompanyId, auth_user_id: legacyUserId, status: "active" }] : []));
      return;
    }
    response.statusCode = 404;
    response.end(JSON.stringify({ message: "Not found" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No isolated source listener");
    const legacy = legacyVisitClient(`http://127.0.0.1:${address.port}`, "synthetic-key");
    const carbonUrl = process.env.CITAS_TEST_POSTGREST_URL ?? process.env.SUPABASE_URL;
    const carbonKey = process.env.CITAS_TEST_POSTGREST_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!legacy || !carbonUrl || !carbonKey) throw new Error("Synthetic Supabase test configuration is required");
    const carbon = createClient(carbonUrl, carbonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    await seed(f, async (trx) => {
      await sql`INSERT INTO "customerAccount" (id, "companyId", "customerId", active) VALUES (${USER}, ${f.companyId}, ${f.customerId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES (${USER}, ${f.companyId}, 'customer') ON CONFLICT DO NOTHING`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${legacyCompanyId}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity" ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy") VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${legacyCompanyId}::uuid, ${legacyUserId}::uuid, ${legacyClientId}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitType" (id, "companyId", name, kind, "createdBy") VALUES (${typeId}, ${f.companyId}, 'Service', 'Service', ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyType" ("companyId", "visitTypeId", "externalCode", "createdBy") VALUES (${f.companyId}, ${typeId}, 'servicio', ${USER})`.execute(trx);
    });
    const dependencies = {
      legacy, carbon,
      context: async () => createServiceContext({
        actor: { type: "system", onBehalfOf: USER },
        company: { id: f.companyId, groupId: f.groupId }, origin: NO_ORIGIN,
        caller: carbon, system: () => carbon, pg: () => f.db, kv: () => redis
      })
    };
    const body = {
      type: "servicio", companyId: legacyCompanyId, worksiteId: null,
      locationDraft: { name: "Site", address: "Address", timezone: "America/Mexico_City" },
      description: "Service", preferredWindows: [{ startsAt: "2099-01-05T09:00:00Z", endsAt: "2099-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }],
      idempotencyKey: "http-synthetic-key"
    };
    const send = (data: unknown, token = "synthetic-valid-token") => handleLegacyVisitRequests(new Request("https://example.invalid/api/v1/citas/solicitudes", {
      method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(data)
    }), dependencies);

    expect((await handleLegacyVisitRequests(new Request("https://example.invalid/api/v1/citas/solicitudes"), dependencies)).status).toBe(401);
    expect((await send(body, "synthetic-invalid-token")).status).toBe(401);
    expect((await send({ ...body, companyId: crypto.randomUUID() })).status).toBe(403);
    const first = await send(body);
    expect(first.status).toBe(201);
    const created = await first.json();
    expect(created.data.id).toMatch(/^[0-9a-f-]{36}$/);
    const replay = await send(body);
    expect(replay.status).toBe(201);
    expect((await replay.json()).data).toEqual(created.data);
    expect((await send({ ...body, description: "Different" })).status).toBe(409);
    const early = await send({ ...body, idempotencyKey: "http-early-key", preferredWindows: [{ startsAt: "2000-01-05T09:00:00Z", endsAt: "2000-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }] });
    expect(early.status).toBe(422);
    expect((await early.json()).error.code).toBe("antes_del_minimo");

    const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(2_000_001)); controller.close(); } });
    const oversized = new Request("https://example.invalid/api/v1/citas/solicitudes", {
      method: "POST", headers: { authorization: "Bearer synthetic-valid-token" }, body: stream, duplex: "half"
    } as RequestInit & { duplex: "half" });
    expect(oversized.headers.has("content-length")).toBe(false);
    expect((await handleLegacyVisitRequests(oversized, dependencies)).status).toBe(413);
    const listing = await handleLegacyVisitRequests(new Request("https://example.invalid/api/v1/citas/solicitudes", { headers: { authorization: "Bearer synthetic-valid-token" } }), dependencies);
    expect(listing.status).toBe(503);
    legacyActive = false;
    expect((await send({ ...body, idempotencyKey: "http-revoked-key" })).status).toBe(403);
    legacyActive = true;
    await sql`UPDATE "customerAccount" SET active = false WHERE id = ${USER} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect((await send({ ...body, idempotencyKey: "http-inactive-key" })).status).toBe(403);
    await sql`UPDATE "customerAccount" SET active = true WHERE id = ${USER} AND "companyId" = ${f.companyId}`.execute(f.db);
    await sql`DELETE FROM "userToCompany" WHERE "userId" = ${USER} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect((await send({ ...body, idempotencyKey: "http-membership-key" })).status).toBe(403);
    const count = await sql<{ n: string }>`SELECT count(*) AS n FROM "serviceVisitRequest" WHERE "companyId" = ${f.companyId}`.execute(f.db);
    expect(count.rows[0].n).toBe("1");
    expect(authRequests).toBeGreaterThanOrEqual(10);
  } finally {
    server.close();
    await once(server, "close");
    await f.cleanup();
  }
});
