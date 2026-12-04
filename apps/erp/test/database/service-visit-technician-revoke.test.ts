// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { deactivateLegacyTechnicianIdentity } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest(
  "deactivating a technician revokes pending access once under concurrency",
  async () => {
    const f = await alwaysPostFixture();
    const db = await connectLocalTestDatabase({ maxConnections: 2 });
    const admin = crypto.randomUUID(),
      technician = crypto.randomUUID(),
      sourceId = crypto.randomUUID();
    const identityId = `${f.prefix}-identity`;
    let role = "admin",
      reads = 0;
    const legacy = {
      from() {
        reads++;
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          limit() {
            return this;
          },
          async abortSignal() {
            return {
              data: [{ id: crypto.randomUUID(), auth_user_id: admin, role, active: true }],
              error: null,
            };
          },
        };
      },
    } as unknown as SupabaseClient;
    const ctx = {
      actor: { type: "user", userId: admin, role: "employee" },
      auditUserId: admin,
      company: { id: f.companyId },
      asSystem: { pg: db },
      can: () => true,
    } as unknown as ServiceContext;
    try {
      await seed(f, async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        for (const id of [admin, technician])
          await sql`INSERT INTO "user" (id,email) VALUES (${id},${`${id}@synthetic.invalid`})`.execute(
            trx,
          );
        await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType") VALUES (${`${f.prefix}-admin`},'Admin',${f.companyId},'Admin'),(${`${f.prefix}-tech`},'Tech',${f.companyId},NULL)`.execute(
          trx,
        );
        await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active) VALUES (${admin},${f.companyId},${`${f.prefix}-admin`},true),(${technician},${f.companyId},${`${f.prefix}-tech`},true)`.execute(
          trx,
        );
        await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${admin},${f.companyId},'employee'),(${technician},${f.companyId},'employee')`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
        await sql`INSERT INTO "serviceVisitTechnicianIdentity" (id,"companyId","employeeId","legacyBackofficeUserId","legacyAuthUserId","createdBy") VALUES (${identityId},${f.companyId},${technician},${sourceId}::uuid,${technician}::uuid,${admin})`.execute(
          trx,
        );
        await sql`INSERT INTO "serviceVisitTechnicianAccess" ("companyId","identityId","tokenHash","phoneSnapshot","expiresAt","createdBy") VALUES (${f.companyId},${identityId},${createHash("sha256").update(crypto.randomUUID()).digest("hex")},'synthetic',now()+interval '1 hour',${admin})`.execute(
          trx,
        );
      });
      const input = { identityId };
      expect(
        await deactivateLegacyTechnicianIdentity({ ...ctx, can: () => false }, legacy, input),
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(reads).toBe(0);
      const offline = {
        from() {
          throw new Error("source unavailable");
        },
      } as unknown as SupabaseClient;
      expect(await deactivateLegacyTechnicianIdentity(ctx, offline, input)).toEqual({
        ok: false,
        reason: "unavailable",
      });
      role = "executive";
      expect(await deactivateLegacyTechnicianIdentity(ctx, legacy, input)).toEqual({
        ok: false,
        reason: "forbidden",
      });
      role = "admin";
      expect(
        await deactivateLegacyTechnicianIdentity(
          { ...ctx, company: { ...ctx.company, id: crypto.randomUUID() } },
          legacy,
          input,
        ),
      ).toEqual({ ok: false, reason: "forbidden" });
      const result = await Promise.all([
        deactivateLegacyTechnicianIdentity(ctx, legacy, input),
        deactivateLegacyTechnicianIdentity(ctx, legacy, input),
      ]);
      expect(result.filter((value) => value.ok && value.deactivated)).toHaveLength(1);
      expect(result.filter((value) => value.ok && !value.deactivated)).toHaveLength(1);
      const state = await sql<{ active: boolean; revoked: boolean; count: string }>`SELECT i.active,
      (SELECT "revokedAt" IS NOT NULL FROM "serviceVisitTechnicianAccess" WHERE "identityId"=i.id AND "companyId"=i."companyId") AS revoked,
      (SELECT count(*)::text FROM "serviceVisitTechnicianIdentityEvent" WHERE "identityId"=i.id AND "companyId"=i."companyId" AND "eventType" IN ('link_revoked','identity_deactivated')) AS count
      FROM "serviceVisitTechnicianIdentity" i WHERE i.id=${identityId} AND i."companyId"=${f.companyId}`.execute(
        db,
      );
      expect(state.rows).toEqual([{ active: false, revoked: true, count: "2" }]);
    } finally {
      await db.destroy();
      await f.cleanup();
    }
  },
);
