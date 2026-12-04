// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { getServiceVisitEvents } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { connectLocalTestDatabase, databaseTest } from "./fixtures/local-database";

databaseTest("event sequence follows transitions even when transaction timestamps disagree", async () => {
  const f = await alwaysPostFixture();
  const early = await connectLocalTestDatabase();
  const late = await connectLocalTestDatabase();
  const type = `${f.prefix}-type`, visit = `${f.prefix}-visit`;
  let started!: () => void, proceed!: () => void;
  const active = new Promise<void>((resolve) => { started = resolve; });
  const release = new Promise<void>((resolve) => { proceed = resolve; });
  let pending: Promise<void> | undefined;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
        VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
    });
    pending = early.transaction().execute(async (trx) => {
      await sql`SELECT now()`.execute(trx);
      started();
      await release;
      await sql`UPDATE "serviceVisit" SET status='In Progress',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(trx);
    });
    void pending.catch(() => undefined);
    await Promise.race([active, pending]);
    await sql`SELECT pg_sleep(0.05)`.execute(late);
    await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(late);
    proceed();
    await pending;
    const events = await sql<{ status: string; sequence: string; time: string }>`SELECT status,"sequence"::text, "createdAt"::text AS time
      FROM "serviceVisitEvent" WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${visit} ORDER BY "sequence"`.execute(f.db);
    expect(events.rows.map(({ status, sequence }) => ({ status, sequence }))).toEqual([
      { status: "Pending", sequence: "1" },
      { status: "Scheduled", sequence: "2" },
      { status: "In Progress", sequence: "3" }
    ]);
    expect(Date.parse(events.rows[2].time)).toBeLessThan(Date.parse(events.rows[1].time));
    const client = createClient<Database>("http://127.0.0.1:39871", "synthetic-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.delete("authorization");
        headers.delete("apikey");
        return fetch(String(input).replace("/rest/v1/", "/"), { ...init, headers });
      } }
    });
    const read = await getServiceVisitEvents(client, f.companyId, visit);
    expect(read.error).toBeNull();
    expect(read.data?.map((event) => event.status)).toEqual(["Pending", "Scheduled", "In Progress"]);
    await expect(sql`UPDATE "serviceVisitEvent" SET "sequence"=5 WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${visit}`.execute(f.db)).rejects.toThrow(/VISIT_LOG_IMMUTABLE/);
  } finally {
    proceed();
    await pending?.catch(() => undefined);
    await early.destroy();
    await late.destroy();
    await f.cleanup();
  }
});

databaseTest("old and restored event sequences stay intact and future events append", async () => {
  const f = await alwaysPostFixture();
  const type = `${f.prefix}-type`, visit = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`SET LOCAL "app.backup_load"='on'`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
        VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitEvent" (id,"companyId","serviceVisitId",status,"sequence","createdBy") VALUES
        (${`${visit}-old`},${f.companyId},${visit},'Pending',NULL,${USER}),
        (${`${visit}-restored`},${f.companyId},${visit},'Pending',7,${USER})`.execute(trx);
    });
    await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${USER} WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(f.db);
    const events = await sql<{ id: string; sequence: string | null }>`SELECT id,"sequence"::text FROM "serviceVisitEvent"
      WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${visit} ORDER BY "sequence" NULLS FIRST`.execute(f.db);
    expect(events.rows.map((row) => row.sequence)).toEqual([null, "7", "8"]);
  } finally { await f.cleanup(); }
});

databaseTest("the PostgREST history keeps sequence order across page boundaries", async () => {
  const f = await alwaysPostFixture();
  const type = `${f.prefix}-type`, visit = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy")
        VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitEvent" (id,"companyId","serviceVisitId",status,"createdBy")
        SELECT ${`${visit}-event-`} || n::text,${f.companyId},${visit},'Pending',${USER} FROM generate_series(1,1001) n`.execute(trx);
    });
    const client = createClient<Database>("http://127.0.0.1:39871", "synthetic-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.delete("authorization");
        headers.delete("apikey");
        return fetch(String(input).replace("/rest/v1/", "/"), { ...init, headers });
      } }
    });
    const read = await getServiceVisitEvents(client, f.companyId, visit);
    expect(read.error).toBeNull();
    expect(read.data).toHaveLength(1002);
    expect(read.data?.map((event) => event.sequence)).toEqual(Array.from({ length: 1002 }, (_, index) => index + 1));
  } finally { await f.cleanup(); }
});
