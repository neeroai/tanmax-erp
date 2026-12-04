// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { signVisit, visitSignaturePath } from "../../../mes/app/services/visits.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase } from "./fixtures/local-database";
import { postgrestTest } from "./fixtures/local-supabase";
import { backendPid } from "./fixtures/row-lock-race";

postgrestTest("a concurrent signature cannot replace the first signature", async (client) => {
  const f = await alwaysPostFixture();
  const holder = await connectLocalTestDatabase();
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  const firstPath = visitSignaturePath(f.companyId, visitId, "abcdefghijklmnop");
  let ready!: () => void;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { ready = resolve; });
  const unlocked = new Promise<void>((resolve) => { release = resolve; });
  let transaction: Promise<void> | undefined;
  let attempt: ReturnType<typeof signVisit> | undefined;
  let settled = false;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'Scheduled' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
      await sql`UPDATE "serviceVisit" SET status = 'In Progress' WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
    });
    const holderPid = await backendPid(holder);
    transaction = holder.transaction().execute(async (trx) => {
      await sql`UPDATE "serviceVisit" SET "signaturePath" = ${firstPath}, "signedByName" = 'First'
        WHERE id = ${visitId} AND "companyId" = ${f.companyId} AND status = 'In Progress' AND "signaturePath" IS NULL`.execute(trx);
      ready();
      await unlocked;
    });
    void transaction.catch(() => undefined);
    await Promise.race([held, transaction]);
    attempt = signVisit(client, {
      companyId: f.companyId,
      visitId,
      userId: USER,
      signedByName: "Second",
      signatureToken: "ponmlkjihgfedcba"
    });
    void attempt.finally(() => { settled = true; }).catch(() => undefined);
    const deadline = performance.now() + 15_000;
    let blocked = false;
    while (performance.now() < deadline && !settled) {
      const { rows } = await sql<{ blocked: boolean }>`SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity WHERE ${holderPid} = ANY(pg_blocking_pids(pid))
      ) AS blocked`.execute(f.db);
      if (rows[0]?.blocked) { blocked = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(blocked).toBe(true);
    release();
    await transaction;
    const result = await attempt;
    expect(result.error).toBeNull();
    expect(result.data).toBeNull();
    const { rows } = await sql<{ signaturePath: string; signedByName: string }>`
      SELECT "signaturePath", "signedByName" FROM "serviceVisit"
      WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(f.db);
    expect(rows).toEqual([{ signaturePath: firstPath, signedByName: "First" }]);
  } finally {
    release();
    await transaction?.catch(() => undefined);
    await attempt?.catch(() => undefined);
    await holder.destroy();
    await f.cleanup();
  }
});
