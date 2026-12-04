// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest(
  "technician identities are tenant scoped and opaque links have one live record",
  async () => {
    const f = await alwaysPostFixture();
    const other = await alwaysPostFixture();
    const db = await connectLocalTestDatabase({ maxConnections: 2 });
    const employee = crypto.randomUUID();
    const legacyUser = crypto.randomUUID();
    const legacyAuth = employee;
    const identity = `${f.prefix}-technician-identity`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "user" (id, email) VALUES (${employee}, ${`${employee}@identity.invalid`})`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-type`}, 'Type', ${f.companyId})`.execute(
          trx,
        );
        await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active) VALUES (${employee}, ${f.companyId}, ${`${f.prefix}-type`}, true)`.execute(
          trx,
        );
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
        await sql`INSERT INTO "serviceVisitTechnicianIdentity" (id, "companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
        VALUES (${identity}, ${f.companyId}, ${employee}, ${legacyUser}::uuid, ${legacyAuth}::uuid, ${USER})`.execute(
          trx,
        );
      });
      await expect(
        sql`INSERT INTO "serviceVisitTechnicianIdentity" ("companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
      VALUES (${other.companyId}, ${employee}, ${legacyUser}::uuid, ${legacyAuth}::uuid, ${USER})`.execute(
          db,
        ),
      ).rejects.toThrow();
      await expect(sql`INSERT INTO "serviceVisitTechnicianIdentity" ("companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
        VALUES (${f.companyId}, ${employee}, ${crypto.randomUUID()}::uuid, ${crypto.randomUUID()}::uuid, ${USER})`.execute(db))
        .rejects.toThrow("serviceVisitTechnicianIdentity_auth_user_match");
      await expect(
        sql`UPDATE "serviceVisitTechnicianIdentity" SET "legacyAuthUserId" = ${crypto.randomUUID()}::uuid
      WHERE id = ${identity} AND "companyId" = ${f.companyId}`.execute(db),
      ).rejects.toThrow();
      const issue = (hash: string) =>
        sql`INSERT INTO "serviceVisitTechnicianAccess" ("companyId", "identityId", "tokenHash", "phoneSnapshot", "expiresAt", "createdBy")
      VALUES (${f.companyId}, ${identity}, ${hash}, 'synthetic-number', now() + interval '1 hour', ${USER})`.execute(
          db,
        );
      const attempts = await Promise.allSettled([
        issue(randomBytes(32).toString("hex")),
        issue(randomBytes(32).toString("hex")),
      ]);
      expect(attempts.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(attempts.filter((result) => result.status === "rejected")).toHaveLength(1);
      await expect(
        sql`UPDATE "serviceVisitTechnicianAccess" SET "tokenHash" = ${randomBytes(32).toString("hex")}
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity}`.execute(db),
      ).rejects.toThrow();
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt" = now(), "updatedBy" = ${USER} WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity}`.execute(
        db,
      );
      await expect(
        sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt" = NULL
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity}`.execute(db),
      ).rejects.toThrow();
      await expect(issue(randomBytes(32).toString("hex"))).resolves.toBeDefined();
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt" = now(), "updatedBy" = ${USER} WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "revokedAt" IS NULL`.execute(
        db,
      );
      await expect(issue("bad-hash")).rejects.toThrow();
      await sql`INSERT INTO "serviceVisitTechnicianAccess" ("companyId", "identityId", "tokenHash", "phoneSnapshot", "createdAt", "expiresAt", "createdBy")
      VALUES (${f.companyId}, ${identity}, ${randomBytes(32).toString("hex")}, 'synthetic-number', now() - interval '2 hours', now() - interval '1 hour', ${USER})`.execute(
        db,
      );
      await expect(
        sql`UPDATE "serviceVisitTechnicianAccess" SET "consumedAt" = now(), "updatedBy" = ${USER}
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "revokedAt" IS NULL`.execute(
          db,
        ),
      ).rejects.toThrow();
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt" = now(), "updatedBy" = ${USER} WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "revokedAt" IS NULL`.execute(
        db,
      );
      await issue(randomBytes(32).toString("hex"));
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "consumedAt" = now(), "updatedBy" = ${USER}
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "revokedAt" IS NULL AND "consumedAt" IS NULL`.execute(
        db,
      );
      await expect(
        sql`UPDATE "serviceVisitTechnicianAccess" SET "consumedAt" = NULL
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "consumedAt" IS NOT NULL`.execute(
          db,
        ),
      ).rejects.toThrow();
      await issue(randomBytes(32).toString("hex"));
      await expect(
        sql`UPDATE "serviceVisitTechnicianIdentity" SET active = false, "updatedBy" = ${USER}
        WHERE id = ${identity} AND "companyId" = ${f.companyId}`.execute(db),
      ).rejects.toThrow();
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt" = now(), "updatedBy" = ${USER}
        WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity} AND "revokedAt" IS NULL AND "consumedAt" IS NULL`.execute(
        db,
      );
      await sql`UPDATE "serviceVisitTechnicianIdentity" SET active = false, "updatedBy" = ${USER}
        WHERE id = ${identity} AND "companyId" = ${f.companyId}`.execute(db);
      await expect(
        sql`UPDATE "serviceVisitTechnicianIdentity" SET active = true, "updatedBy" = ${USER}
        WHERE id = ${identity} AND "companyId" = ${f.companyId}`.execute(db),
      ).rejects.toThrow();
      await expect(issue(randomBytes(32).toString("hex"))).rejects.toThrow();
      const events = await sql<{
        eventType: string;
        count: string;
      }>`SELECT "eventType", count(*)::text AS count
        FROM "serviceVisitTechnicianIdentityEvent" WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity}
        GROUP BY "eventType" ORDER BY "eventType"`.execute(db);
      expect(events.rows).toEqual([
        { eventType: "identity_deactivated", count: "1" },
        { eventType: "identity_linked", count: "1" },
        { eventType: "link_consumed", count: "1" },
        { eventType: "link_issued", count: "5" },
        { eventType: "link_revoked", count: "4" },
      ]);
      await expect(
        sql`DELETE FROM "serviceVisitTechnicianIdentityEvent"
        WHERE "companyId" = ${f.companyId} AND "identityId" = ${identity}`.execute(db),
      ).rejects.toThrow();
      const replacement = `${f.prefix}-technician-replacement`;
      await sql`INSERT INTO "serviceVisitTechnicianIdentity" (id, "companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
        VALUES (${replacement}, ${f.companyId}, ${employee}, ${legacyUser}::uuid, ${legacyAuth}::uuid, ${USER})`.execute(
        db,
      );
      const race = await Promise.allSettled([
        sql`UPDATE "serviceVisitTechnicianIdentity" SET active = false, "updatedBy" = ${USER}
          WHERE id = ${replacement} AND "companyId" = ${f.companyId}`.execute(db),
        sql`INSERT INTO "serviceVisitTechnicianAccess" ("companyId", "identityId", "tokenHash", "phoneSnapshot", "expiresAt", "createdBy")
          VALUES (${f.companyId}, ${replacement}, ${randomBytes(32).toString("hex")}, 'synthetic-number', now() + interval '1 hour', ${USER})`.execute(
          db,
        ),
      ]);
      expect(race.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(race.filter((result) => result.status === "rejected")).toHaveLength(1);

      await sql`GRANT SELECT ON "serviceVisitTechnicianIdentity", "serviceVisitTechnicianAccess", "serviceVisitTechnicianIdentityEvent" TO authenticated, anon`.execute(
        db,
      );
      for (const role of ["authenticated", "anon"] as const) {
        const rows = await db.transaction().execute(async (trx) => {
          await sql`SET LOCAL ROLE ${sql.raw(role)}`.execute(trx);
          return sql<{
            count: string;
          }>`SELECT (SELECT count(*) FROM "serviceVisitTechnicianIdentity") +
          (SELECT count(*) FROM "serviceVisitTechnicianAccess") +
          (SELECT count(*) FROM "serviceVisitTechnicianIdentityEvent") AS count`.execute(trx);
        });
        expect(Number(rows.rows[0].count)).toBe(0);
      }
      await expect(
        db.transaction().execute(async (trx) => {
          await sql`DELETE FROM "company" WHERE id = ${f.companyId}`.execute(trx);
          throw new Error("ROLLBACK_SYNTHETIC_PURGE");
        }),
      ).rejects.toThrow("ROLLBACK_SYNTHETIC_PURGE");
    } finally {
      await db.destroy();
      await other.cleanup();
      await f.cleanup();
    }
  },
);
