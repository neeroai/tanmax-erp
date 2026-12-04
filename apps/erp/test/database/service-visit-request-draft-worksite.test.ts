// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { createLegacyCustomerVisitRequest } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("a request and its draft worksite are created once together", async () => {
  const f = await alwaysPostFixture();
  const typeId = `${f.prefix}-draft-type`;
  const actor = {
    ok: true as const,
    companyId: f.companyId,
    customerId: f.customerId,
    userId: USER,
    legacyCompanyId: crypto.randomUUID(),
    legacyUserId: crypto.randomUUID(),
    legacyClientId: crypto.randomUUID()
  };
  const request = {
    visitTypeId: typeId,
    customerLocationId: null,
    locationDraft: { name: "Site", address: "Address", timezone: "America/Mexico_City" },
    customerContactId: null,
    salesOrderId: null,
    quoteId: null,
    description: "Service",
    preferredWindows: [{ startsAt: "2099-01-05T09:00:00Z", endsAt: "2099-01-05T10:00:00Z", timezone: "America/Mexico_City", rank: 1 }],
    sourceRef: null,
    idempotencyKey: `${f.prefix}-draft-site-key`,
    context: {}
  };
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
        VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "customerAccount" (id, "customerId", "companyId", active)
        VALUES (${USER}, ${f.customerId}, ${f.companyId}, true)`.execute(trx);
      await sql`INSERT INTO "userToCompany" ("userId", "companyId", role)
        VALUES (${USER}, ${f.companyId}, 'customer')`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${actor.legacyCompanyId}::uuid, ${USER})`.execute(trx);
      await sql`INSERT INTO "serviceVisitLegacyIdentity"
        ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${f.companyId}, ${f.customerId}, ${USER}, ${actor.legacyCompanyId}::uuid,
          ${actor.legacyUserId}::uuid, ${actor.legacyClientId}::uuid, ${USER})`.execute(trx);
    });
    const first = await createLegacyCustomerVisitRequest(f.db, actor, request);
    expect(first.ok).toBe(true);
    expect(await createLegacyCustomerVisitRequest(f.db, actor, request)).toEqual(first);
    const rows = await sql<{ externalId: string; snapshot: typeof request.locationDraft }>`
      SELECT d."externalId", d.snapshot FROM "serviceVisitLegacyDraftWorksite" d
      JOIN "serviceVisitLegacyRequestWorksite" w ON w."draftWorksiteId" = d.id
        AND w."companyId" = d."companyId" AND w."customerId" = d."customerId"
      JOIN "serviceVisitRequest" r ON r.id = w."requestId" AND r."companyId" = w."companyId"
      WHERE d."companyId" = ${f.companyId} AND r."requesterId" = ${actor.legacyClientId}`.execute(f.db);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0].externalId).toMatch(/^[0-9a-f-]{36}$/);
    expect(rows.rows[0].snapshot).toMatchObject(request.locationDraft);
  } finally {
    await f.cleanup();
  }
});
