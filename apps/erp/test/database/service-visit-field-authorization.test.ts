// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import {
  connectLocalTestDatabase,
  databaseTest
} from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function fixture() {
  const f = await alwaysPostFixture();
  const actor = crypto.randomUUID(),
    group = `${f.prefix}-group-field`;
  const crew = `${f.prefix}-crew`,
    visit = `${f.prefix}-visit`,
    type = `${f.prefix}-type`;
  await seed(f, async (trx) => {
    await sql`SET LOCAL session_replication_role=replica`.execute(trx);
    await sql`INSERT INTO "user" (id,email) VALUES (${actor},${`${actor}@synthetic.invalid`})`.execute(
      trx
    );
    await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${`${f.prefix}-employee-type`},'Employee',${f.companyId})`.execute(
      trx
    );
    await sql`INSERT INTO employee (id,"employeeTypeId","companyId",active) VALUES (${actor},${`${f.prefix}-employee-type`},${f.companyId},true)`.execute(
      trx
    );
    await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${actor},${f.companyId},'employee')`.execute(
      trx
    );
    await sql`SET LOCAL session_replication_role=origin`.execute(trx);
    await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${group},'Field',${f.companyId})`.execute(
      trx
    );
    await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${group},${actor})`.execute(
      trx
    );
    await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew},'Field',${group},${f.companyId},${USER})`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visit},${type},${f.customerId},'2027-01-04','Morning',${crew},${f.companyId},${USER})`.execute(
      trx
    );
    await sql`UPDATE "serviceVisit" SET status='Scheduled' WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(
      trx
    );
    await sql`UPDATE "serviceVisit" SET status='In Progress',"arrivedAt"=now() WHERE id=${visit} AND "companyId"=${f.companyId}`.execute(
      trx
    );
  });
  return { ...f, actor, group, crew, visit };
}

for (const first of ["field", "removal"] as const) {
  databaseTest(
    `crew removal and field piece serialize when ${first} writes first`,
    async () => {
      const f = await fixture();
      const holder = await connectLocalTestDatabase();
      const writer = await connectLocalTestDatabase();
      const held = signal(),
        release = signal();
      let holding: Promise<void> | undefined,
        running: Promise<unknown> | undefined;
      let settled = false;
      try {
        const field = (db: typeof holder) =>
          sql`SELECT public.service_visit_field_action(${f.companyId},${f.visit},${f.actor},'piece',${JSON.stringify({ label: "Window", width: 1, height: 2 })}::jsonb,false) AS ok`.execute(
            db
          );
        const remove = (db: typeof holder) =>
          sql`DELETE FROM membership WHERE "groupId"=${f.group} AND "memberUserId"=${f.actor}`.execute(
            db
          );
        const holderPid = await backendPid(holder),
          writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => {
          if (first === "field") await field(trx);
          else await remove(trx);
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);
        running = first === "field" ? remove(writer) : field(writer);
        void running.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          }
        );
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        expect(settled).toBe(false);
        release.resolve();
        await holding;
        if (first === "field") await expect(running).resolves.toBeDefined();
        else await expect(running).rejects.toThrow(/actor is not assigned/);
        const result = await sql<{
          pieces: number;
        }>`SELECT count(*)::int AS pieces FROM "serviceVisitPiece" WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${f.visit}`.execute(
          f.db
        );
        expect(result.rows[0]?.pieces).toBe(first === "field" ? 1 : 0);
      } finally {
        release.resolve();
        await holding?.catch(() => undefined);
        await running?.catch(() => undefined);
        await holder.destroy();
        await writer.destroy();
        await f.cleanup();
      }
    }
  );
}

databaseTest(
  "field actions recheck state, actor, company, signature and piece version",
  async () => {
    const f = await fixture();
    const other = await fixture();
    try {
      const call = (
        company: string,
        actor: string,
        action: string,
        data: object
      ) =>
        sql<{
          ok: boolean;
        }>`SELECT public.service_visit_field_action(${company},${f.visit},${actor},${action},${JSON.stringify(data)}::jsonb,false) AS ok`.execute(
          f.db
        );
      await expect(
        call(f.companyId, other.actor, "piece", {
          label: "X",
          width: 1,
          height: 1
        })
      ).rejects.toThrow(/employee is inactive/);
      expect(
        (
          await call(other.companyId, other.actor, "piece", {
            label: "X",
            width: 1,
            height: 1
          })
        ).rows[0]?.ok
      ).toBe(false);
      expect(
        (
          await call(f.companyId, f.actor, "piece", {
            label: "Window",
            width: 1,
            height: 2
          })
        ).rows[0]?.ok
      ).toBe(true);
      const p = await sql<{
        id: string;
        version: number;
      }>`SELECT id,version FROM "serviceVisitPiece" WHERE "companyId"=${f.companyId} AND "serviceVisitId"=${f.visit}`.execute(
        f.db
      );
      expect(
        (
          await call(f.companyId, f.actor, "removePiece", {
            pieceId: p.rows[0]!.id,
            expectedVersion: 1
          })
        ).rows[0]?.ok
      ).toBe(false);
      expect(
        (
          await call(f.companyId, f.actor, "sign", {
            signatureToken: "abcdefghijklmnop",
            signedByName: "Signer"
          })
        ).rows[0]?.ok
      ).toBe(true);
      expect(
        (
          await call(f.companyId, f.actor, "sign", {
            signatureToken: "qrstuvwxyzABCDEF",
            signedByName: "Signer"
          })
        ).rows[0]?.ok
      ).toBe(false);
      expect(
        (
          await call(f.companyId, f.actor, "report", {
            from: "In Progress",
            step: "finish"
          })
        ).rows[0]?.ok
      ).toBe(true);
      expect(
        (
          await call(f.companyId, f.actor, "piece", {
            label: "Late",
            width: 1,
            height: 1
          })
        ).rows[0]?.ok
      ).toBe(false);
      expect(
        (
          await call(f.companyId, f.actor, "removePiece", {
            pieceId: p.rows[0]!.id,
            expectedVersion: 0
          })
        ).rows[0]?.ok
      ).toBe(false);
    } finally {
      await other.cleanup();
      await f.cleanup();
    }
  }
);

databaseTest(
  "an authenticated client cannot impersonate the server operation",
  async () => {
    const f = await fixture();
    try {
      await expect(
        f.db.transaction().execute(async (trx) => {
          await sql`SET LOCAL ROLE authenticated`.execute(trx);
          await sql`SELECT set_config('request.jwt.claims', ${JSON.stringify({ sub: f.actor, role: "authenticated" })}, true)`.execute(
            trx
          );
          await sql`SELECT public.service_visit_field_action(${f.companyId},${f.visit},${f.actor},'piece',${JSON.stringify({ label: "X", width: 1, height: 1 })}::jsonb,false)`.execute(
            trx
          );
        })
      ).rejects.toThrow(/service operation required/);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "the first arrival remains unchanged after a second report",
  async () => {
    const f = await fixture();
    try {
      await sql`UPDATE "serviceVisit" SET "arrivedAt"=NULL WHERE id=${f.visit} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      const call = () =>
        sql<{
          ok: boolean;
        }>`SELECT public.service_visit_field_action(${f.companyId},${f.visit},${f.actor},'report',${JSON.stringify({ from: "In Progress", step: "arrive" })}::jsonb,false) AS ok`.execute(
          f.db
        );
      expect((await call()).rows[0]?.ok).toBe(true);
      const before = await sql<{
        arrivedAt: Date;
      }>`SELECT "arrivedAt" FROM "serviceVisit" WHERE id=${f.visit} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      expect((await call()).rows[0]?.ok).toBe(false);
      const after = await sql<{
        arrivedAt: Date;
      }>`SELECT "arrivedAt" FROM "serviceVisit" WHERE id=${f.visit} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      expect(after.rows[0]?.arrivedAt).toEqual(before.rows[0]?.arrivedAt);
    } finally {
      await f.cleanup();
    }
  }
);

for (const first of ["field", "deactivation"] as const) {
  databaseTest(
    `employee deactivation and field action serialize when ${first} writes first`,
    async () => {
      const f = await fixture(),
        holder = await connectLocalTestDatabase(),
        writer = await connectLocalTestDatabase();
      const held = signal(),
        release = signal();
      let holding: Promise<void> | undefined,
        running: Promise<unknown> | undefined,
        settled = false;
      try {
        const field = (db: typeof holder) =>
          sql`SELECT public.service_visit_field_action(${f.companyId},${f.visit},${f.actor},'piece',${JSON.stringify({ label: "Window", width: 1, height: 2 })}::jsonb,false)`.execute(
            db
          );
        const deactivate = (db: typeof holder) =>
          sql`UPDATE employee SET active=false WHERE id=${f.actor} AND "companyId"=${f.companyId}`.execute(
            db
          );
        const holderPid = await backendPid(holder),
          writerPid = await backendPid(writer);
        holding = holder.transaction().execute(async (trx) => {
          if (first === "field") await field(trx);
          else await deactivate(trx);
          held.resolve();
          await release.promise;
        });
        void holding.catch(() => undefined);
        await Promise.race([held.promise, holding]);
        running = first === "field" ? deactivate(writer) : field(writer);
        void running.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          }
        );
        await waitUntilBlocked(f.db, holderPid, writerPid, () => settled);
        expect(settled).toBe(false);
        release.resolve();
        await holding;
        if (first === "field") await expect(running).resolves.toBeDefined();
        else await expect(running).rejects.toThrow(/employee is inactive/);
      } finally {
        release.resolve();
        await holding?.catch(() => undefined);
        await running?.catch(() => undefined);
        await holder.destroy();
        await writer.destroy();
        await f.cleanup();
      }
    }
  );
}

databaseTest(
  "an unassigned employee cannot probe whether a piece exists",
  async () => {
    const f = await fixture();
    try {
      const inserted = await sql<{
        id: string;
      }>`INSERT INTO "serviceVisitPiece" ("companyId","serviceVisitId",label,width,height,"createdBy") VALUES (${f.companyId},${f.visit},'Window',1,1,${USER}) RETURNING id`.execute(
        f.db
      );
      await sql`DELETE FROM membership WHERE "groupId"=${f.group} AND "memberUserId"=${f.actor}`.execute(
        f.db
      );
      for (const pieceId of [inserted.rows[0]!.id, `${f.prefix}-missing`]) {
        const data = JSON.stringify({ pieceId, expectedVersion: 0 });
        await expect(
          sql`SELECT public.service_visit_field_action(${f.companyId},${f.visit},${f.actor},'removePiece',${data}::jsonb,false)`.execute(
            f.db
          )
        ).rejects.toThrow(/actor is not assigned/);
      }
    } finally {
      await f.cleanup();
    }
  }
);
