// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import {
  saveVisitPiece,
  deleteVisitPiece
} from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import {
  connectLocalTestDatabase,
  databaseTest
} from "./fixtures/local-database";
import { backendPid, waitUntilBlocked } from "./fixtures/row-lock-race";

for (const second of ["edit", "delete"] as const) {
  databaseTest(
    `stale piece ${second} cannot overwrite a concurrent edit`,
    async () => {
      const f = await alwaysPostFixture();
      const holder = await connectLocalTestDatabase();
      const one = await connectLocalTestDatabase();
      const two = await connectLocalTestDatabase();
      const visit = `${f.prefix}-visit`;
      const piece = `${f.prefix}-piece`;
      try {
        await seed(f, async (trx) => {
          await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-type`},'Service','Service',${f.companyId},${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${visit},${`${f.prefix}-type`},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisitPiece" (id,"serviceVisitId",label,width,height,"companyId","createdBy") VALUES (${piece},${visit},'Original',1,1,${f.companyId},${USER})`.execute(
            trx
          );
        });
        const args = {
          companyId: f.companyId,
          serviceVisitId: visit,
          userId: USER,
          id: piece,
          expectedVersion: 0
        };
        const edit = (db: typeof one, label: string) =>
          saveVisitPiece(db, {
            ...args,
            piece: {
              label,
              area: null,
              width: 1,
              height: 1,
              salesOrderLineId: null
            }
          });
        const pids = await Promise.all([holder, one, two].map(backendPid));
        let first!: ReturnType<typeof edit>;
        let other!:
          | ReturnType<typeof edit>
          | ReturnType<typeof deleteVisitPiece>;
        let firstDone = false;
        let otherDone = false;
        await holder.transaction().execute(async (trx) => {
          await sql`SELECT id FROM "serviceVisitPiece" WHERE id=${piece} AND "companyId"=${f.companyId} FOR UPDATE`.execute(
            trx
          );
          first = edit(one, "First");
          void first.finally(() => {
            firstDone = true;
          });
          await waitUntilBlocked(f.db, pids[0]!, pids[1]!, () => firstDone);
          other =
            second === "edit"
              ? edit(two, "Second")
              : deleteVisitPiece(two, args);
          void other.finally(() => {
            otherDone = true;
          });
          await waitUntilBlocked(f.db, pids[1]!, pids[2]!, () => otherDone);
          expect(firstDone || otherDone).toBe(false);
        });
        const results = await Promise.all([first, other]);
        expect(results.every((result) => result.ok)).toBe(true);
        const applied = results.filter(
          (result) =>
            result.ok &&
            ("deleted" in result.value
              ? result.value.deleted
              : result.value.id !== null)
        );
        expect(applied).toHaveLength(1);
        const rows = await sql<{
          version: number;
          label: string;
        }>`SELECT version,label FROM "serviceVisitPiece" WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
          f.db
        );
        if (rows.rows.length) {
          expect(rows.rows[0]!.version).toBe(1);
          expect(["First", "Second"]).toContain(rows.rows[0]!.label);
        } else expect(second).toBe("delete");
      } finally {
        await holder.destroy();
        await one.destroy();
        await two.destroy();
        await f.cleanup();
      }
    }
  );
}

databaseTest(
  "a direct piece update advances its version and stale deletion is refused",
  async () => {
    const f = await alwaysPostFixture();
    const visit = `${f.prefix}-visit`;
    const piece = `${f.prefix}-piece`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-type`},'Service','Service',${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${visit},${`${f.prefix}-type`},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisitPiece" (id,"serviceVisitId",label,width,height,"companyId","createdBy") VALUES (${piece},${visit},'Original',1,1,${f.companyId},${USER})`.execute(
          trx
        );
      });
      await sql`UPDATE "serviceVisitPiece" SET label='Updated' WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      const result = await deleteVisitPiece(f.db, {
        companyId: f.companyId,
        serviceVisitId: visit,
        id: piece,
        expectedVersion: 0
      });
      expect(result).toEqual({ ok: true, value: { deleted: false } });
      const rows = await sql<{
        version: number;
        label: string;
      }>`SELECT version,label FROM "serviceVisitPiece" WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      expect(rows.rows).toEqual([{ version: 1, label: "Updated" }]);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "backup-mode restores a version and later edits advance it",
  async () => {
    const f = await alwaysPostFixture();
    const visit = `${f.prefix}-visit`;
    const piece = `${f.prefix}-piece`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${`${f.prefix}-type`},'Service','Service',${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${visit},${`${f.prefix}-type`},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(
          trx
        );
        await sql`SET LOCAL app.backup_load = 'on'`.execute(trx);
        await sql`INSERT INTO "serviceVisitPiece" (id,"serviceVisitId",label,width,height,"companyId","createdBy",version) VALUES (${piece},${visit},'Restored',1,1,${f.companyId},${USER},7)`.execute(
          trx
        );
        await sql`UPDATE "serviceVisitPiece" SET version=9 WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
          trx
        );
      });
      await sql`UPDATE "serviceVisitPiece" SET label='Next' WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      const result = await sql<{
        version: number;
      }>`SELECT version FROM "serviceVisitPiece" WHERE id=${piece} AND "companyId"=${f.companyId}`.execute(
        f.db
      );
      expect(result.rows).toEqual([{ version: 10 }]);
    } finally {
      await f.cleanup();
    }
  }
);
