// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createServiceContext } from "@carbon/api/service-fn.server";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { sql } from "kysely";
import { expect, vi } from "vitest";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

const state = vi.hoisted(() => ({ rule: vi.fn() }));
vi.mock("@tanmax/plataforma/approvals.server", async (original) => ({
  ...(await original<typeof import("@tanmax/plataforma/approvals.server")>()),
  canApproveRequest: async () => true,
  getApprovalRuleByAmount: state.rule
}));
import { decideServiceVisit } from "../../app/modules/service/service.server";
import { notifyVisitApprovers } from "../../app/modules/service/service.service";

// The database refuses the crew recipient lookup and counts the refusals; every other statement runs.
function withoutCrewLookup(db: Kysely<KyselyDatabase>) {
  const refused = { count: 0 };
  const guarded = db.withPlugin({
    transformQuery(args) {
      if (JSON.stringify(args.node).includes("service_visit_crew_member_ids")) {
        refused.count += 1;
        throw new Error("synthetic recipient lookup failure");
      }
      return args.node;
    },
    async transformResult(args) {
      return args.result;
    }
  });
  return { guarded, refused };
}

// An in-memory system client holding the one visit the decision names.
function systemWithVisit(companyId: string, visitId: string) {
  return {
    from() {
      const filters: Array<[string, unknown]> = [];
      const query = {
        select: () => query,
        match(values: Record<string, unknown>) {
          filters.push(...Object.entries(values));
          return query;
        },
        eq(column: string, value: unknown) {
          filters.push([column, value]);
          return query;
        },
        async maybeSingle() {
          const row = { id: visitId, companyId };
          return {
            data: filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value) ? { id: visitId } : null,
            error: null
          };
        }
      };
      return query;
    }
  };
}

databaseTest(
  "a failed recipient lookup does not undo a successful decision response",
  async () => {
    const f = await alwaysPostFixture();
    const visitId = `${f.prefix}-visit`;
    const typeId = `${f.prefix}-type`;
    const lookup = withoutCrewLookup(f.db);
    const ctx = createServiceContext({
      actor: { type: "system", onBehalfOf: USER },
      company: { id: f.companyId, groupId: f.groupId },
      caller: {} as never,
      system: () => systemWithVisit(f.companyId, visitId) as never,
      pg: () => lookup.guarded,
      kv: () => {
        throw new Error("no kv");
      }
    });
    try {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${typeId}, 'Service', 'Service', ${f.companyId}, ${USER})`.execute(trx);
        await sql`INSERT INTO "serviceVisit" (id, "visitTypeId", "customerId", "visitDate", slot, "companyId", "createdBy")
          VALUES (${visitId}, ${typeId}, ${f.customerId}, '2027-01-04', 'Morning', ${f.companyId}, ${USER})`.execute(trx);
        await sql`INSERT INTO "approvalRequest" ("documentType", "documentId", status, "requestedBy", "companyId", "createdBy")
          VALUES ('serviceVisit', ${visitId}, 'Pending', ${USER}, ${f.companyId}, ${USER})`.execute(trx);
      });
      const result = await decideServiceVisit(ctx, {
        serviceVisitId: visitId,
        decision: "Approved"
      });
      expect(result.error).toBeNull();
      expect(result.data).toEqual({
        serviceVisitId: visitId,
        decision: "Approved"
      });
      const decided = await sql<{ request: string; visit: string }>`SELECT a.status::text AS request, v.status::text AS visit
        FROM "approvalRequest" a JOIN "serviceVisit" v ON v.id=a."documentId" AND v."companyId"=a."companyId"
        WHERE a."documentId"=${visitId} AND a."companyId"=${f.companyId}`.execute(f.db);
      expect(decided.rows).toEqual([{ request: "Approved", visit: "Scheduled" }]);
      expect(lookup.refused.count).toBe(1);
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest(
  "an approval-rule lookup failure cannot reverse a completed request",
  async () => {
    const f = await alwaysPostFixture();
    const ctx = createServiceContext({
      actor: { type: "system", onBehalfOf: USER },
      company: { id: f.companyId, groupId: f.groupId },
      caller: {} as never,
      system: () => ({}) as never,
      pg: () => f.db,
      kv: () => {
        throw new Error("no kv");
      }
    });
    try {
      state.rule.mockRejectedValue(
        new Error("synthetic approval lookup failure")
      );
      await expect(
        notifyVisitApprovers(ctx, `${f.prefix}-visit`)
      ).resolves.toBeUndefined();
    } finally {
      await f.cleanup();
    }
  }
);
