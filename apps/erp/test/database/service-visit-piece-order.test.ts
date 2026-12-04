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

async function fixture() {
  const f = await alwaysPostFixture();
  const order = `${f.prefix}-order`;
  const otherOrder = `${f.prefix}-other-order`;
  const line = `${f.prefix}-line`;
  const otherLine = `${f.prefix}-other-line`;
  const visit = `${f.prefix}-visit`;
  const piece = `${f.prefix}-piece`;
  await seed(f, async (trx) => {
    await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy")
      VALUES (${`${f.prefix}-type`},'Service','Service',${f.companyId},${USER})`.execute(
      trx
    );
    for (const id of [order, otherOrder]) {
      await sql`INSERT INTO "salesOrder" (id,"salesOrderId","customerId","currencyCode","exchangeRate","locationId",status,"companyId","createdBy")
        VALUES (${id},${id},${f.customerId},'USD',1,${f.locationId},'Ready',${f.companyId},${USER})`.execute(
        trx
      );
    }
    for (const [id, orderId] of [
      [line, order],
      [otherLine, otherOrder]
    ]) {
      await sql`INSERT INTO "salesOrderLine" (id,"salesOrderId","salesOrderLineType",description,"companyId","createdBy")
        VALUES (${id},${orderId},'Comment','Window',${f.companyId},${USER})`.execute(
        trx
      );
    }
    await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"salesOrderId","companyId","createdBy")
      VALUES (${visit},${`${f.prefix}-type`},${f.customerId},'2027-01-04','Morning',${order},${f.companyId},${USER})`.execute(
      trx
    );
  });
  return { ...f, order, otherOrder, line, otherLine, visit, piece };
}

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

databaseTest(
  "pieces only link to the visit's order and survive line deletion",
  async () => {
    const f = await fixture();
    const other = await fixture();
    try {
      const insert = (line: string | null) =>
        sql`INSERT INTO "serviceVisitPiece"
      (id,"serviceVisitId","salesOrderLineId",label,width,height,"companyId","createdBy")
      VALUES (${f.piece},${f.visit},${line},'Window',1,1,${f.companyId},${USER})`.execute(
          f.db
        );
      await expect(insert(f.otherLine)).rejects.toThrow(
        /VISIT_PIECE_ORDER_MISMATCH/
      );
      await expect(insert(other.line)).rejects.toThrow(
        /VISIT_PIECE_ORDER_MISMATCH/
      );
      await insert(f.line);
      await expect(
        sql`UPDATE "serviceVisit" SET "salesOrderId"=${f.otherOrder} WHERE id=${f.visit}`.execute(
          f.db
        )
      ).rejects.toThrow(/VISIT_PIECE_ORDER_MISMATCH/);
      await expect(
        sql`UPDATE "salesOrderLine" SET "salesOrderId"=${f.otherOrder} WHERE id=${f.line}`.execute(
          f.db
        )
      ).rejects.toThrow(/VISIT_PIECE_ORDER_MISMATCH/);
      await expect(
        sql`UPDATE "salesOrderLine" SET "companyId"=${other.companyId} WHERE id=${f.line}`.execute(
          f.db
        )
      ).rejects.toThrow(/VISIT_PIECE_ORDER_MISMATCH/);
      await sql`DELETE FROM "salesOrderLine" WHERE id=${f.line}`.execute(f.db);
      const result = await sql<{
        salesOrderLineId: string | null;
      }>`SELECT "salesOrderLineId" FROM "serviceVisitPiece" WHERE id=${f.piece}`.execute(
        f.db
      );
      expect(result.rows).toEqual([{ salesOrderLineId: null }]);
    } finally {
      await other.cleanup();
      await f.cleanup();
    }
  }
);

for (const target of ["line", "visit"] as const) {
  for (const first of ["piece", "parent"] as const) {
    databaseTest(
      `piece and ${target} order change serialize when ${first} writes first`,
      async () => {
        const f = await fixture();
        const holder = await connectLocalTestDatabase();
        const writer = await connectLocalTestDatabase();
        const held = signal();
        const release = signal();
        let holding: Promise<void> | undefined;
        let running: Promise<unknown> | undefined;
        let settled = false;
        try {
          const piece = (db: typeof holder) =>
            sql`INSERT INTO "serviceVisitPiece"
          (id,"serviceVisitId","salesOrderLineId",label,width,height,"companyId","createdBy")
          VALUES (${f.piece},${f.visit},${f.line},'Window',1,1,${f.companyId},${USER})`.execute(
              db
            );
          const move = (db: typeof holder) =>
            target === "line"
              ? sql`UPDATE "salesOrderLine" SET "salesOrderId"=${f.otherOrder} WHERE id=${f.line}`.execute(
                  db
                )
              : sql`UPDATE "serviceVisit" SET "salesOrderId"=${f.otherOrder} WHERE id=${f.visit}`.execute(
                  db
                );
          const holderPid = await backendPid(holder);
          const writerPid = await backendPid(writer);
          holding = holder.transaction().execute(async (trx) => {
            if (first === "piece") await piece(trx);
            else await move(trx);
            held.resolve();
            await release.promise;
          });
          void holding.catch(() => undefined);
          await Promise.race([held.promise, holding]);
          running = first === "piece" ? move(writer) : piece(writer);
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
          await expect(running).rejects.toThrow(/VISIT_PIECE_ORDER_MISMATCH/);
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
}
