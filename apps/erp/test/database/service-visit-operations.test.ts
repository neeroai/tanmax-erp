// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The operations of a service visit (.ai/specs/2026-12-02-service-visits.md)
// through the real API: scheduling, authorization, change, cancellation, closing
// and the service job of a billable one. Local database only.

import { sql } from "kysely";
import { expect } from "vitest";
import * as visits from "../../app/modules/service/service.server";
import { alwaysPostFixture, type Fixture, seed, USER } from "./fixtures/always-post";
import {
  patientServiceRoleClient,
  operationContext,
  postgrestTest as localTest
} from "./fixtures/local-supabase";

// Each case makes a company, so its first reads wait for the schema cache.
const postgrestTest = (name: string, fn: () => Promise<void>) =>
  localTest(name, fn, 300_000);

type Ready = {
  f: Fixture;
  ctx: ReturnType<typeof operationContext>;
  types: Record<string, string>;
  crewId: string;
  siteId: string;
  siteOf: string;
};

// The result is an envelope; a refusal is an error with a message.
const ok = <T>(result: T) => {
  const error = (result as { error?: { message?: string } | null })?.error;
  expect(error?.message ?? null).toBeNull();
  expect(result instanceof Error ? result.message : null).toBeNull();
  return (
    result && typeof result === "object" && "data" in result
      ? (result as { data: unknown }).data
      : result
  ) as never;
};
const refusal = (result: unknown): string => {
  const error = result as { message?: string; error?: { message?: string } };
  return error?.error?.message ?? error?.message ?? "";
};

async function withOperations(run: (r: Ready) => Promise<void>, rule = false) {
  const client = patientServiceRoleClient()!;
  const f = await alwaysPostFixture();
  try {
    const crewId = `${f.prefix}-crew`;
    const siteId = `${f.prefix}-site`;
    await seed(f, async (trx) => {
      await sql`INSERT INTO "address" (id, "addressLine1", "companyId")
        VALUES (${`${siteId}-address`}, 'Street 1', ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "customerLocation" (id, name, "customerId", "addressId", "companyId")
        VALUES (${siteId}, 'Site', ${f.customerId}, ${`${siteId}-address`}, ${f.companyId})`.execute(trx);
      await sql`INSERT INTO "crew" (id, name, "companyId", "createdBy")
        VALUES (${crewId}, 'Crew A', ${f.companyId}, ${USER})`.execute(trx);
      if (rule) {
        // Only an active employee decides.
        // Both triggers join company groups this fixture does not have.
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO "employeeType" (id, name, "companyId")
          VALUES (${`${f.prefix}-type`}, 'Executive', ${f.companyId})`.execute(trx);
        await sql`INSERT INTO "employee" (id, "companyId", "employeeTypeId", active)
          VALUES (${USER}, ${f.companyId}, ${`${f.prefix}-type`}, true)`.execute(trx);
        await sql`SET LOCAL session_replication_role = origin`.execute(trx);
        await sql`INSERT INTO "approvalRule" ("documentType", enabled, "defaultApproverId", "companyId", "createdBy")
          VALUES ('serviceVisit', true, ${USER}, ${f.companyId}, ${USER})`.execute(trx);
      }
    });
    const ctx = operationContext(f, client, USER);
    const list = ok(await visits.getServiceVisitTypes(ctx, {})) as {
      id: string;
      kind: string;
    }[];
    const types = Object.fromEntries(list.map((type) => [type.kind, type.id]));
    await run({ f, ctx, types, crewId, siteId, siteOf: f.customerId });
  } finally {
    await f.cleanup();
  }
}

const schedule = (r: Ready, kind = "Service", extra: Record<string, unknown> = {}) =>
  visits.createServiceVisit(r.ctx, {
    visitTypeId: r.types[kind],
    customerId: r.f.customerId,
    customerLocationId: r.siteId,
    visitDate: "2027-01-04",
    slot: "Morning",
    crewId: r.crewId,
    billable: false,
    ...extra
  } as never);

const statusOf = async (r: Ready, id: string) =>
  (
    await sql<{ status: string; reason: string | null }>`
      SELECT status, reason FROM "serviceVisit" WHERE id = ${id}`.execute(r.f.db)
  ).rows[0];

postgrestTest("the five kinds are there, and only once", () =>
  withOperations(async (r) => {
    expect(Object.keys(r.types).sort()).toEqual([
      "Delivery",
      "Installation",
      "Measurement",
      "Pickup",
      "Service"
    ]);
    const again = ok(await visits.getServiceVisitTypes(r.ctx, {})) as unknown[];
    expect(again).toHaveLength(5);
  })
);

postgrestTest("an unpaged visit read includes every page while a limited read stays paged", () =>
  withOperations(async (r) => {
    await seed(r.f, async (trx) => {
      await sql`INSERT INTO "serviceVisit"
        (id, "companyId", "visitTypeId", "customerId", "customerLocationId", "visitDate", slot, "createdBy")
        SELECT ${`${r.f.prefix}-visit-`} || lpad(n::text, 4, '0'), ${r.f.companyId}, ${r.types.Service},
          ${r.f.customerId}, ${r.siteId}, '2027-01-04', 'Morning', ${USER}
        FROM generate_series(1, 1001) AS n`.execute(trx);
    });
    const all = ok(await visits.getServiceVisits(r.ctx, {
      startDate: "2027-01-04", endDate: "2027-01-04"
    } as never)) as { rows: { id: string }[]; count: number };
    expect(all.rows).toHaveLength(1001);
    expect(all.count).toBe(1001);
    expect(all.rows.at(-1)?.id).toBe(`${r.f.prefix}-visit-1001`);

    const page = ok(await visits.getServiceVisits(r.ctx, {
      startDate: "2027-01-04", endDate: "2027-01-04", limit: 50, offset: 10
    } as never)) as { rows: { id: string }[] };
    expect(page.rows).toHaveLength(50);
    expect(page.rows[0].id).toBe(`${r.f.prefix}-visit-0011`);
  })
);

postgrestTest("without a rule a visit of each kind is scheduled at once", () =>
  withOperations(async (r) => {
    const orderId = `${r.f.prefix}-installation-order`;
    await sql`INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
      "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
      VALUES (${orderId}, 'PED-1', ${r.f.customerId}, 'USD', 1, ${r.f.locationId},
        'Ready', '{"tipo":"unico"}'::jsonb, ${r.f.companyId}, ${USER})`.execute(r.f.db);
    const days = ["04", "05", "06", "07", "08"];
    for (const [i, kind] of Object.keys(r.types).entries()) {
      const { id, waits } = ok(
        await schedule(r, kind, {
          visitDate: `2027-01-${days[i]}`,
          ...(kind === "Installation" ? { salesOrderId: orderId } : {})
        })
      ) as { id: string; waits: boolean };
      expect(waits).toBe(false);
      expect((await statusOf(r, id)).status).toBe("Scheduled");
    }
    const read = ok(
      await visits.getServiceVisits(r.ctx, {
        startDate: "2027-01-04",
        endDate: "2027-01-08"
      } as never)
    ) as { rows?: unknown[] } | unknown[];
    expect(Array.isArray(read) ? read : read.rows).toHaveLength(5);
  })
);

postgrestTest("an installation cannot be scheduled without an order", () =>
  withOperations(async (r) => {
    expect(refusal(await schedule(r, "Installation"))).toMatch(/VISIT_ORDER_REQUIRED/);
    const result = await sql<{ count: string }>`SELECT count(*)::text AS count
      FROM "serviceVisit" WHERE "companyId" = ${r.f.companyId}`.execute(r.f.db);
    expect(result.rows[0].count).toBe("0");
  })
);

postgrestTest("with a rule the visit waits, keeps its slot and is authorized", () =>
  withOperations(async (r) => {
    const { id } = ok(await schedule(r)) as { id: string };
    expect((await statusOf(r, id)).status).toBe("Pending");
    expect(refusal(await schedule(r))).toMatch(/crew_morning/);
    ok(
      await visits.decideServiceVisit(r.ctx, {
        serviceVisitId: id,
        decision: "Approved"
      })
    );
    expect((await statusOf(r, id)).status).toBe("Scheduled");
  }, true)
);

postgrestTest("a rejected visit says why and gives its slot back", () =>
  withOperations(async (r) => {
    const { id } = ok(await schedule(r)) as { id: string };
    expect(
      refusal(
        await visits.decideServiceVisit(r.ctx, {
          serviceVisitId: id,
          decision: "Rejected"
        })
      )
    ).toMatch(/reason/);
    ok(
      await visits.decideServiceVisit(r.ctx, {
        serviceVisitId: id,
        decision: "Rejected",
        notes: "no crew"
      })
    );
    expect(await statusOf(r, id)).toEqual({ status: "Cancelled", reason: "no crew" });
    ok(await schedule(r));
  }, true)
);

postgrestTest("a change keeps the old slot until it is authorized", () =>
  withOperations(async (r) => {
    const { id } = ok(await schedule(r)) as { id: string };
    ok(await visits.decideServiceVisit(r.ctx, { serviceVisitId: id, decision: "Approved" }));
    const next = ok(
      await visits.rescheduleServiceVisit(r.ctx, {
        serviceVisitId: id,
        visitDate: "2027-01-05",
        slot: "Afternoon",
        crewId: r.crewId,
        reason: "client asked"
      } as never)
    ) as { id: string };
    expect((await statusOf(r, id)).status).toBe("Scheduled");
    ok(await visits.decideServiceVisit(r.ctx, { serviceVisitId: next.id, decision: "Approved" }));
    expect((await statusOf(r, id)).status).toBe("Cancelled");
    expect((await statusOf(r, next.id)).status).toBe("Scheduled");
  }, true)
);

postgrestTest("cancelling a scheduled visit is asked for, and withdrawing is not", () =>
  withOperations(async (r) => {
    const first = ok(await schedule(r)) as { id: string };
    ok(
      await visits.cancelServiceVisit(r.ctx, {
        serviceVisitId: first.id,
        reason: "typed twice"
      })
    );
    expect((await statusOf(r, first.id)).status).toBe("Cancelled");

    const { id } = ok(await schedule(r)) as { id: string };
    ok(await visits.decideServiceVisit(r.ctx, { serviceVisitId: id, decision: "Approved" }));
    ok(await visits.cancelServiceVisit(r.ctx, { serviceVisitId: id, reason: "site closed" }));
    expect((await statusOf(r, id)).status).toBe("Scheduled");
    ok(await visits.decideServiceVisit(r.ctx, { serviceVisitId: id, decision: "Approved" }));
    expect(await statusOf(r, id)).toEqual({ status: "Cancelled", reason: "site closed" });
  }, true)
);

postgrestTest("a measurement goes from the field to closed, and can be sent back", () =>
  withOperations(async (r) => {
    const { id } = ok(await schedule(r, "Measurement")) as { id: string };
    const report = (step: string, reason?: string) =>
      visits.reportServiceVisit(r.ctx, { serviceVisitId: id, step, reason } as never);
    expect(refusal(await report("arrive"))).toMatch(/VISIT_TRANSITION/);
    expect(refusal(await report("notDone"))).toMatch(/reason/);
    for (const step of ["start", "arrive", "finish"]) ok(await report(step));
    const close = (outcome: string, comment?: string) =>
      visits.validateServiceVisit(r.ctx, { serviceVisitId: id, outcome, comment } as never);
    expect(refusal(await close("Completed"))).toMatch(/VISIT_WITHOUT_PIECES/);
    expect(refusal(await close("Returned"))).toMatch(/comment/);
    ok(await close("Returned", "window missing"));
    ok(
      await visits.upsertServiceVisitPiece(r.ctx, {
        serviceVisitId: id,
        label: "W1",
        width: 1.2,
        height: 2
      } as never)
    );
    ok(await report("finish"));
    ok(await close("Completed"));
    const read = ok(await visits.getServiceVisit(r.ctx, { serviceVisitId: id })) as {
      visit: { status: string };
      pieces: unknown[];
      events: { status: string }[];
    };
    expect(read.visit.status).toBe("Completed");
    expect(read.pieces).toHaveLength(1);
    expect(read.events.at(-1)?.status).toBe("Completed");
  })
);

postgrestTest("a billable visit opens exactly one service job, a free one none", () =>
  withOperations(async (r) => {
    await sql`INSERT INTO "sequence" ("table", name, prefix, next, size, step, "companyId")
      VALUES ('serviceJob', 'Service Job', 'SJ', 0, 6, 1, ${r.f.companyId})
      ON CONFLICT DO NOTHING`.execute(r.f.db);
    const free = ok(await schedule(r)) as { id: string };
    const open = (id: string) =>
      visits.openServiceVisitJob(r.ctx, {
        serviceVisitId: id,
        locationId: r.f.locationId
      });
    expect(refusal(await open(free.id))).toMatch(/VISIT_NOT_BILLABLE/);
    const paid = ok(
      await schedule(r, "Service", {
        slot: "Afternoon",
        billable: true,
        notes: "motor"
      })
    ) as { id: string };
    const first = ok(await open(paid.id)) as { serviceJobId: string };
    const second = ok(await open(paid.id)) as { serviceJobId: string };
    expect(second.serviceJobId).toBe(first.serviceJobId);
    const jobs = await sql<{ n: string }>`SELECT count(*) AS n FROM "serviceJob"
      WHERE "companyId" = ${r.f.companyId}`.execute(r.f.db);
    expect(Number(jobs.rows[0].n)).toBe(1);
  })
);

postgrestTest("a site of another customer is refused", () =>
  withOperations(async (r) => {
    const other = `${r.f.prefix}-customer2`;
    await sql`INSERT INTO "customer" (id, "readableId", name, "companyId")
      VALUES (${other}, ${other}, ${other}, ${r.f.companyId})`.execute(r.f.db);
    expect(refusal(await schedule(r, "Service", { customerId: other }))).toBeTruthy();
  })
);
