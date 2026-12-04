// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { reconcileLegacyTechnicianIdentity } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed } from "./fixtures/always-post";
import {
  connectLocalTestDatabase,
  databaseTest
} from "./fixtures/local-database";

databaseTest(
  "only a source administrator can explicitly reconcile an active technician",
  async () => {
    const f = await alwaysPostFixture();
    const other = await alwaysPostFixture();
    const db = await connectLocalTestDatabase({ maxConnections: 2 });
    const admin = crypto.randomUUID();
    const technician = crypto.randomUUID();
    const adminSource = crypto.randomUUID();
    const technicianSource = crypto.randomUUID();
    const sourceRows = [
      { id: adminSource, auth_user_id: admin, role: "admin", active: true },
      {
        id: technicianSource,
        auth_user_id: technician,
        role: "tecnico",
        active: true
      }
    ];
    let sourceReads = 0;
    const legacy = {
      from() {
        sourceReads++;
        let key = "";
        let value = "";
        return {
          select() {
            return this;
          },
          eq(k: string, v: string) {
            key = k;
            value = v;
            return this;
          },
          limit() {
            return this;
          },
          async abortSignal() {
            return {
              data: sourceRows.filter(
                (row) => row[key as "id" | "auth_user_id"] === value
              ),
              error: null
            };
          }
        };
      }
    } as unknown as SupabaseClient;
    const ctx = {
      actor: { type: "user", userId: admin, role: "employee" },
      auditUserId: admin,
      company: { id: f.companyId },
      asSystem: { pg: db },
      can: () => true
    } as unknown as ServiceContext;
    const input = {
      legacyBackofficeUserId: technicianSource,
      employeeId: technician
    };
    try {
      await seed(f, async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        for (const id of [admin, technician])
          await sql`INSERT INTO "user" (id, email) VALUES (${id}, ${`${id}@identity.invalid`})`.execute(
            trx
          );
        await sql`INSERT INTO "employeeType" (id, name, "companyId", "systemType") VALUES
        (${`${f.prefix}-admin`}, 'Admin', ${f.companyId}, 'Admin'), (${`${f.prefix}-tech`}, 'Technician', ${f.companyId}, NULL)`.execute(
          trx
        );
        await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES
        (${admin}, ${f.companyId}, ${`${f.prefix}-admin`}, true), (${technician}, ${f.companyId}, ${`${f.prefix}-tech`}, true)`.execute(
          trx
        );
        await sql`INSERT INTO "userToCompany" ("userId", "companyId", role) VALUES
        (${admin}, ${f.companyId}, 'employee'), (${technician}, ${f.companyId}, 'employee')`.execute(
          trx
        );
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      });
      expect(
        await reconcileLegacyTechnicianIdentity(
          { ...ctx, can: () => false },
          legacy,
          input
        )
      ).toEqual({ ok: false, reason: "forbidden" });
      expect(sourceReads).toBe(0);
      const offline = {
        from() {
          throw new Error("source unavailable");
        }
      } as unknown as SupabaseClient;
      expect(
        await reconcileLegacyTechnicianIdentity(ctx, offline, input)
      ).toEqual({ ok: false, reason: "unavailable" });
      sourceRows[0].role = "executive";
      expect(
        await reconcileLegacyTechnicianIdentity(ctx, legacy, input)
      ).toEqual({ ok: false, reason: "forbidden" });
      sourceRows[0].role = "admin";
      sourceRows[1].active = false;
      expect(
        await reconcileLegacyTechnicianIdentity(ctx, legacy, input)
      ).toEqual({ ok: false, reason: "forbidden" });
      sourceRows[1].active = true;
      expect(
        await reconcileLegacyTechnicianIdentity(
          { ...ctx, company: { ...ctx.company, id: other.companyId } },
          legacy,
          input
        )
      ).toEqual({ ok: false, reason: "forbidden" });
      const [first, second] = await Promise.all([
        reconcileLegacyTechnicianIdentity(ctx, legacy, input),
        reconcileLegacyTechnicianIdentity(ctx, legacy, input)
      ]);
      expect(first.ok && second.ok && first.id === second.id).toBe(true);
      expect(
        [first.ok && first.created, second.ok && second.created].sort()
      ).toEqual([false, true]);
      const events = await sql<{
        count: string;
      }>`SELECT count(*)::text AS count FROM "serviceVisitTechnicianIdentityEvent"
      WHERE "companyId" = ${f.companyId} AND "createdBy" = ${admin} AND "eventType" = 'identity_linked'`.execute(
        db
      );
      expect(Number(events.rows[0]?.count)).toBe(1);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE employee SET active = false WHERE id = ${technician} AND "companyId" = ${f.companyId}`.execute(trx);
      });
      expect(await reconcileLegacyTechnicianIdentity(ctx, legacy, input)).toEqual({ ok: false, reason: "forbidden" });
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE employee SET active = true WHERE id = ${technician} AND "companyId" = ${f.companyId}`.execute(trx);
      });
      const otherSource = crypto.randomUUID();
      sourceRows.push({
        id: otherSource,
        auth_user_id: technician,
        role: "tecnico",
        active: true
      });
      expect(
        await reconcileLegacyTechnicianIdentity(ctx, legacy, {
          ...input,
          legacyBackofficeUserId: otherSource
        })
      ).toEqual({ ok: false, reason: "forbidden" });
      sourceRows.splice(1, 1);
      expect(
        await reconcileLegacyTechnicianIdentity(ctx, legacy, {
          ...input,
          legacyBackofficeUserId: otherSource
        })
      ).toEqual({ ok: false, reason: "conflict" });
    } finally {
      await db.destroy();
      await other.cleanup();
      await f.cleanup();
    }
  }
);
