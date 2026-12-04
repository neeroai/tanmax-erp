// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { findExpiredVisitHolds } from "../../../../packages/jobs/src/inngest/functions/tasks/service-visit-holds-query";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest(
  "the sweep finds expired initial and reschedule holds, but not future holds",
  async () => {
    const f = await alwaysPostFixture();
    const type = `${f.prefix}-type`;
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id,name,kind,"companyId","createdBy") VALUES (${type},'Service','Service',${f.companyId},${USER})`.execute(
          trx
        );
        for (const [kind, future] of [
          ["initial", false],
          ["reschedule", false],
          ["reschedule", true]
        ] as const) {
          const key = `${f.prefix}-${kind}-${future}`;
          await sql`INSERT INTO "serviceVisit" (id,"visitTypeId","customerId","visitDate",slot,"companyId","createdBy") VALUES (${key},${type},${f.customerId},'2027-01-04','Morning',${f.companyId},${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "approvalRequest" (id,"documentType","documentId","companyId","requestedBy","createdBy",status) VALUES (${`${key}-approval`},'serviceVisit',${key},${f.companyId},${USER},${USER},'Pending')`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisitRequest" (id,"companyId","customerId","visitTypeId","requestType",source,"requesterType","requesterId",description,status,"resultVisitId","idempotencyKey","requestPayload","createdBy") VALUES (${`${key}-request`},${f.companyId},${f.customerId},${type},${kind},'customer','customer','requester','Service','converted',${key},${key},'{}'::jsonb,${USER})`.execute(
            trx
          );
          await sql`INSERT INTO "serviceVisitReservation" (id,"companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"holdExpiresAt","createdAt","createdBy") VALUES (${`${key}-reservation`},${f.companyId},${key},'legacy-citas',${crypto.randomUUID()}::uuid,'tentative','2027-01-04T09:00:00Z','2027-01-04T10:00:00Z','UTC',CASE WHEN ${future} THEN now() + interval '1 hour' ELSE now() - interval '1 hour' END,now() - interval '2 hours',${USER})`.execute(
            trx
          );
        }
      });
      const found = await findExpiredVisitHolds(f.db);
      expect(
        found.due
          .filter((row) => row.companyId === f.companyId)
          .map((row) => row.id)
          .sort()
      ).toEqual(
        [
          `${f.prefix}-initial-false-reservation`,
          `${f.prefix}-reschedule-false-reservation`
        ].sort()
      );
    } finally {
      await f.cleanup();
    }
  }
);
