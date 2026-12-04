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

for (const change of ["delete", "move"] as const) {
  for (const first of ["piece", "visit"] as const) {
    databaseTest(
      `the last piece ${change} and validation serialize when ${first} writes first`,
      async () => {
        const f = await alwaysPostFixture();
        const holder = await connectLocalTestDatabase();
        const writer = await connectLocalTestDatabase();
        const held = signal();
        const release = signal();
        const typeId = `${f.prefix}-visit-type`;
        const visitId = `${f.prefix}-visit`;
        const otherVisitId = `${f.prefix}-other-visit`;
        const pieceId = `${f.prefix}-piece`;
        const reviewerId = `${f.prefix}-reviewer`;
        let holding: Promise<void> | undefined;
        let running: Promise<unknown> | undefined;
        let settled = false;
        try {
          await seed(f, async (trx) => {
            // Validation requires an active administrator separate from the
            // synthetic system actor used to seed the visit.
            await sql`SET LOCAL session_replication_role = replica`.execute(trx);
            await sql`INSERT INTO "user" (id,email)
              VALUES (${reviewerId},${`${reviewerId}@synthetic.invalid`})`.execute(trx);
            await sql`INSERT INTO "employeeType" (id,name,"companyId","systemType")
              VALUES (${`${f.prefix}-admin-type`},'Admin',${f.companyId},'Admin')`.execute(trx);
            await sql`INSERT INTO employee (id,"companyId","employeeTypeId",active)
              VALUES (${reviewerId},${f.companyId},${`${f.prefix}-admin-type`},true)`.execute(trx);
            await sql`INSERT INTO "userToCompany" ("userId","companyId",role)
              VALUES (${reviewerId},${f.companyId},'employee')`.execute(trx);
            await sql`SET LOCAL session_replication_role = origin`.execute(trx);
            await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${typeId}, 'Measurement', 'Measurement', ${f.companyId}, ${USER})`.execute(
              trx
            );
            await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(
              trx
            );
            if (change === "move") {
              await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
            VALUES (${otherVisitId}, ${typeId}, ${f.customerId}, '2027-01-05', 'Morning', ${f.companyId}, ${USER})`.execute(
                trx
              );
            }
            await sql`INSERT INTO "serviceVisitPiece" (id, "serviceVisitId", label, width, height, "companyId", "createdBy")
          VALUES (${pieceId}, ${visitId}, 'Window', 1, 1, ${f.companyId}, ${USER})`.execute(
              trx
            );
            for (const status of ["Scheduled", "In Progress", "To Validate"]) {
              if (status === "To Validate") {
                await sql`UPDATE "serviceVisit" SET "arrivedAt" = NOW()
                  WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(trx);
              }
              await sql`UPDATE "serviceVisit" SET status = ${status}::"serviceVisitStatus" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(
                trx
              );
            }
          });

          const remove = (db: typeof holder) =>
            change === "delete"
              ? sql`DELETE FROM "serviceVisitPiece"
            WHERE id = ${pieceId} AND "serviceVisitId" = ${visitId} AND "companyId" = ${f.companyId}`.execute(
                  db
                )
              : sql`UPDATE "serviceVisitPiece" SET "serviceVisitId" = ${otherVisitId}
            WHERE id = ${pieceId} AND "serviceVisitId" = ${visitId} AND "companyId" = ${f.companyId}`.execute(
                  db
                );
          const complete = (db: typeof holder) =>
            sql`UPDATE "serviceVisit"
        SET status = 'Completed', "validatedBy" = ${reviewerId}, "validatedAt" = NOW(), "updatedBy" = ${reviewerId}
        WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(db);

          const holderPid = await backendPid(holder);
          const writerPid = await backendPid(writer);
          holding = holder.transaction().execute(async (trx) => {
            if (first === "piece") await remove(trx);
            else await complete(trx);
            held.resolve();
            await release.promise;
          });
          void holding.catch(() => undefined);
          await Promise.race([held.promise, holding]);
          running = first === "piece" ? complete(writer) : remove(writer);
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
          await expect(running).rejects.toThrow(
            first === "piece" ? /VISIT_WITHOUT_PIECES/ : /VISIT_CLOSED/
          );
          const { rows } = await sql<{ status: string; pieces: number }>`
        SELECT status::text, (SELECT count(*)::int FROM "serviceVisitPiece" p
          WHERE p."serviceVisitId" = v.id AND p."companyId" = v."companyId") AS pieces
        FROM "serviceVisit" v WHERE v.id = ${visitId} AND v."companyId" = ${f.companyId}`.execute(
            f.db
          );
          expect(rows).toEqual([
            first === "piece"
              ? { status: "To Validate", pieces: 0 }
              : { status: "Completed", pieces: 1 }
          ]);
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

databaseTest("deleting a visit still cascades its pieces", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-visit-type`;
  const visitId = `${f.prefix}-visit`;
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(
        trx
      );
      await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
        VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(
        trx
      );
      await sql`INSERT INTO "serviceVisitPiece" ("serviceVisitId", label, width, height, "companyId", "createdBy")
        VALUES (${visitId}, 'Window', 1, 1, ${f.companyId}, ${USER})`.execute(
        trx
      );
    });
    await sql`DELETE FROM "serviceVisit" WHERE id = ${visitId} AND "companyId" = ${f.companyId}`.execute(
      f.db
    );
    const { rows } = await sql<{
      pieces: number;
    }>`SELECT count(*)::int AS pieces FROM "serviceVisitPiece"
      WHERE "serviceVisitId" = ${visitId} AND "companyId" = ${f.companyId}`.execute(
      f.db
    );
    expect(rows).toEqual([{ pieces: 0 }]);
  } finally {
    await f.cleanup();
  }
});
