// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac } from "node:crypto";
import { sql } from "kysely";
import { expect, it } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { hasLocalDatabase } from "./fixtures/local-database";

const endpoint = process.env.CITAS_TEST_STORAGE_URL;
const key = "synthetic-local-jwt-secret-32-characters-minimum";
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
function token(role: string, sub?: string) {
  const body = `${encode({ alg: "HS256", typ: "JWT" })}.${encode({ role, sub, exp: Math.floor(Date.now() / 1000) + 300 })}`;
  return `${body}.${createHmac("sha256", key).update(body).digest("base64url")}`;
}

it.skipIf(!hasLocalDatabase || !endpoint)(
  "Storage HTTP enforces visit and request attachment access",
  async () => {
    if (
      !endpoint ||
      !["localhost", "127.0.0.1", "[::1]"].includes(new URL(endpoint).hostname)
    )
      throw new Error("A local CITAS_TEST_STORAGE_URL is required");
    if (!process.env.CI)
      throw new Error("This Storage test requires a disposable database");
    const f = await alwaysPostFixture();
    const actors = [crypto.randomUUID(), crypto.randomUUID()];
    const type = `${f.prefix}-type-storage`;
    const groups = [`${f.prefix}-storage-a`, `${f.prefix}-storage-b`];
    const crews = [`${f.prefix}-crew-a`, `${f.prefix}-crew-b`];
    const visits = [`${f.prefix}-visit-a`, `${f.prefix}-visit-b`];
    try {
      // These grants are present in Supabase but missing from the isolated dump.
      await sql`GRANT USAGE ON SCHEMA storage TO authenticated, service_role`.execute(
        f.db
      );
      await sql`GRANT SELECT ON "serviceVisit" TO authenticated`.execute(f.db);
      await seed(f, async (trx) => {
        await sql`SET LOCAL session_replication_role=replica`.execute(trx);
        const employeeType = `${f.prefix}-employee-type`;
        await sql`INSERT INTO "employeeType" (id,name,"companyId") VALUES (${employeeType},'Employee',${f.companyId})`.execute(
          trx
        );
        for (const actor of actors) {
          await sql`INSERT INTO "user" (id,email) VALUES (${actor},${`${actor}@synthetic.invalid`})`.execute(
            trx
          );
          await sql`INSERT INTO "userToCompany" ("userId","companyId",role) VALUES (${actor},${f.companyId},'employee')`.execute(
            trx
          );
          await sql`INSERT INTO employee (id,"employeeTypeId","companyId",active) VALUES (${actor},${employeeType},${f.companyId},true)`.execute(
            trx
          );
        }
        await sql`SET LOCAL session_replication_role=origin`.execute(trx);
        await sql`INSERT INTO "group" (id,name,"companyId") VALUES (${groups[0]},'A',${f.companyId}),(${groups[1]},'B',${f.companyId})`.execute(
          trx
        );
        await sql`INSERT INTO membership ("groupId","memberUserId") VALUES (${groups[0]},${actors[0]}),(${groups[1]},${actors[1]})`.execute(
          trx
        );
        await sql`INSERT INTO crew (id,name,"groupId","companyId","createdBy") VALUES (${crews[0]},'A',${groups[0]},${f.companyId},${USER}),(${crews[1]},'B',${groups[1]},${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(
          trx
        );
        await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"crewId","companyId","createdBy") VALUES (${visits[0]},${type},${f.customerId},'2099-01-05','Morning',${crews[0]},${f.companyId},${USER}),(${visits[1]},${type},${f.customerId},'2099-01-05','Morning',${crews[1]},${f.companyId},${USER})`.execute(
          trx
        );
        await sql`UPDATE "serviceVisit" SET status='Scheduled' WHERE id=ANY(${visits})`.execute(
          trx
        );
        await sql`UPDATE "serviceVisit" SET status='In Progress' WHERE id=ANY(${visits})`.execute(
          trx
        );
      });
      const keys = visits.map(
        (v) => `${f.companyId}/service-visit/${v}/images/photo.txt`
      );
      const requestKey = `${f.companyId}/service-visit-request/request/secret.txt`;
      for (const path of [...keys, requestKey]) {
        const result = await fetch(
          `${endpoint}/object/${f.companyId}/${path}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token("service_role")}`,
              "Content-Type": "text/plain"
            },
            body: "synthetic file"
          }
        );
        expect(result.status, await result.text()).toBe(200);
      }
      const read = async (actor: string, path: string) =>
        fetch(`${endpoint}/object/authenticated/${f.companyId}/${path}`, {
          headers: { Authorization: `Bearer ${token("authenticated", actor)}` }
        });
      const denied = async (actor: string, path: string) => {
        const response = await read(actor, path);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          statusCode: "404",
          code: "NoSuchKey"
        });
      };
      expect((await read(actors[0]!, keys[0]!)).status).toBe(200);
      await denied(actors[0]!, keys[1]!);
      expect((await read(actors[1]!, keys[1]!)).status).toBe(200);
      await denied(actors[1]!, keys[0]!);
      await denied(actors[0]!, requestKey);
      await denied(crypto.randomUUID(), keys[0]!);
    await denied(
      actors[0]!,
      `${f.companyId}//service-visit/${visits[1]}/images/photo.txt`
    );
    await denied(
      actors[0]!,
      `${f.companyId}//service-visit-request/request/secret.txt`
    );
    } finally {
      await f.cleanup();
    }
  },
  60_000
);
