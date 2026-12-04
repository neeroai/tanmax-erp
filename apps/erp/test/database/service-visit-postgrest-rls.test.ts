// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac } from "node:crypto";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { hasLocalDatabase } from "./fixtures/local-database";

// This endpoint is a disposable local PostgREST with a synthetic signing key;
// the test refuses anything except loopback and never uses real credentials.
const endpoint = process.env.CITAS_TEST_POSTGREST_URL;
const key = "synthetic-local-jwt-secret-32-characters-minimum";
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function token(subject: string) {
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ sub: subject, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 300 })}`;
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

it.skipIf(!hasLocalDatabase || !endpoint)(
  "PostgREST visit policies isolate crews and companies for signed users",
  async () => {
    if (
      !endpoint ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(endpoint).hostname)
    )
      throw new Error("A local CITAS_TEST_POSTGREST_URL is required");
    const first = await alwaysPostFixture();
    const second = await alwaysPostFixture();
    const actors = [
      crypto.randomUUID(),
      crypto.randomUUID(),
      crypto.randomUUID()
    ];
    const type = `${first.prefix}-type-rls`;
    const group = [`${first.prefix}-group-a`, `${first.prefix}-group-b`];
    const crew = [`${first.prefix}-crew-a`, `${first.prefix}-crew-b`];
    const visit = [
      `${first.prefix}-visit-a`,
      `${first.prefix}-visit-b`,
      `${second.prefix}-visit`
    ];
    try {
      // The isolated schema dump does not include the default API grants.
      await sql`GRANT SELECT ON "serviceVisit" TO authenticated`.execute(
        first.db
      );
      await seed(first, async (trx) => {
        await sql`SET LOCAL session_replication_role=replica`.execute(trx);
        const employeeType = `${first.prefix}-employee-type`;
        await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${employeeType},'Employee',${first.companyId})`.execute(
          trx
        );
        for (const actor of actors) {
          await sql`INSERT INTO "user" (id,email) VALUES (${actor},${`${actor}@synthetic.invalid`})`.execute(
            trx
          );
          await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${actor},${first.companyId},'employee')`.execute(
            trx
          );
          await sql`INSERT INTO employee (id,"employeeTypeId","companyId",active) VALUES (${actor},${employeeType},${first.companyId},true)`.execute(
            trx
          );
        }
        await sql`INSERT INTO permission ("companyId","userId",module,page,level,"createdBy") VALUES (${first.companyId},${actors[2]},'Service','service.visits','View',${USER})`.execute(
          trx
        );
        await sql`SET LOCAL session_replication_role=origin`.execute(trx);
        await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${group[0]},'A',${first.companyId}),(${group[1]},'B',${first.companyId})`.execute(
          trx
        );
        await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${group[0]},${actors[0]}),(${group[1]},${actors[1]})`.execute(
          trx
        );
        await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crew[0]},'A',${group[0]},${first.companyId},${USER}),(${crew[1]},'B',${group[1]},${first.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${first.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visit[0]},${type},${first.customerId},'2099-01-05','Morning',${crew[0]},${first.companyId},${USER}),(${visit[1]},${type},${first.customerId},'2099-01-05','Morning',${crew[1]},${first.companyId},${USER})`.execute(
          trx
        );
      });
      await seed(second, async (trx) => {
        const otherType = `${second.prefix}-type-rls`;
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${otherType},'Service','Service',${second.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${visit[2]},${otherType},${second.customerId},'2099-01-05','Morning',${second.companyId},${USER})`.execute(
          trx
        );
      });
      const read = async (actor: string) => {
        const response = await fetch(
          `${endpoint}/serviceVisit?select=id&id=in.(${visit.join(",")})`,
          { headers: { Authorization: `Bearer ${token(actor)}` } }
        );
        expect(response.status).toBe(200);
        return ((await response.json()) as { id: string }[])
          .map((row) => row.id)
          .sort();
      };
      expect(await read(actors[0]!)).toEqual([visit[0]]);
      expect(await read(actors[1]!)).toEqual([visit[1]]);
      expect(await read(actors[2]!)).toEqual([visit[0], visit[1]].sort());
    } finally {
      await first.cleanup();
      await second.cleanup();
    }
  },
  60_000
);
