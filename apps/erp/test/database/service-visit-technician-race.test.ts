// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { randomBytes } from "node:crypto";
import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("identity deactivation and link issuance serialize in both orders", async () => {
  const f = await alwaysPostFixture();
  const db = await connectLocalTestDatabase({ maxConnections: 2 });
  const employeeA = crypto.randomUUID();
  const employeeB = crypto.randomUUID();
  const identityA = `${f.prefix}-identity-a`;
  const identityB = `${f.prefix}-identity-b`;
  try {
    await seed(f, async (trx) => {
      for (const employee of [employeeA, employeeB]) {
        await sql`INSERT INTO "user" (id, email) VALUES (${employee}, ${`${employee}@identity.invalid`})`.execute(
          trx,
        );
      }
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO "employeeType" (id, name, "companyId") VALUES (${`${f.prefix}-type`}, 'Type', ${f.companyId})`.execute(
        trx,
      );
      for (const employee of [employeeA, employeeB]) {
        await sql`INSERT INTO employee (id, "companyId", "employeeTypeId", active)
          VALUES (${employee}, ${f.companyId}, ${`${f.prefix}-type`}, true)`.execute(trx);
      }
      await sql`SET LOCAL session_replication_role = origin`.execute(trx);
      for (const [id, employee] of [
        [identityA, employeeA],
        [identityB, employeeB],
      ] as const) {
        await sql`INSERT INTO "serviceVisitTechnicianIdentity" (id, "companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
          VALUES (${id}, ${f.companyId}, ${employee}, ${crypto.randomUUID()}::uuid, ${employee}::uuid, ${USER})`.execute(
          trx,
        );
      }
    });
    const insert = (identity: string, trx: typeof db) =>
      sql`INSERT INTO "serviceVisitTechnicianAccess"
      ("companyId", "identityId", "tokenHash", "phoneSnapshot", "expiresAt", "createdBy")
      VALUES (${f.companyId}, ${identity}, ${randomBytes(32).toString("hex")}, 'synthetic-number', now() + interval '1 hour', ${USER})`.execute(
        trx,
      );
    const deactivate = (identity: string, trx: typeof db) =>
      sql`UPDATE "serviceVisitTechnicianIdentity"
      SET active = false, "updatedBy" = ${USER} WHERE id = ${identity} AND "companyId" = ${f.companyId}`.execute(
        trx,
      );

    let releaseFirst!: () => void;
    let signalFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const firstReady = new Promise<void>((resolve) => {
      signalFirst = resolve;
    });
    const first = db.transaction().execute(async (trx) => {
      await deactivate(identityA, trx);
      signalFirst();
      await firstGate;
    });
    await firstReady;
    const rejectedIssue = expect(insert(identityA, db)).rejects.toThrow();
    releaseFirst();
    await first;
    await rejectedIssue;

    let releaseSecond!: () => void;
    let signalSecond!: () => void;
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const secondReady = new Promise<void>((resolve) => {
      signalSecond = resolve;
    });
    const second = db.transaction().execute(async (trx) => {
      await insert(identityB, trx);
      signalSecond();
      await secondGate;
    });
    await secondReady;
    const rejectedDeactivation = expect(deactivate(identityB, db)).rejects.toThrow();
    releaseSecond();
    await second;
    await rejectedDeactivation;
    const consume = () =>
      sql<{ id: string }>`UPDATE "serviceVisitTechnicianAccess"
      SET "consumedAt" = clock_timestamp(), "updatedBy" = ${USER}
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identityB}
        AND "consumedAt" IS NULL AND "revokedAt" IS NULL RETURNING id`.execute(db);
    const consumed = await Promise.all([consume(), consume()]);
    expect(consumed.reduce((total, result) => total + result.rows.length, 0)).toBe(1);
    const audit = await sql<{
      count: string;
    }>`SELECT count(*)::text AS count FROM "serviceVisitTechnicianIdentityEvent"
      WHERE "companyId" = ${f.companyId} AND "identityId" = ${identityB} AND "eventType" = 'link_consumed'`.execute(
      db,
    );
    expect(Number(audit.rows[0]?.count)).toBe(1);
  } finally {
    await db.destroy();
    await f.cleanup();
  }
});
