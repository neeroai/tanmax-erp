// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Service visits (.ai/specs/2026-12-02-service-visits.md), rules V1-V15 enforced
// by the database. Runs against the local database (SUPABASE_DB_URL); skipped
// without one.

import { sql } from "kysely";
import { expect } from "vitest";
import { alwaysPostFixture, type Fixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

const MONDAY = "2027-01-04";
const TUESDAY = "2027-01-05";
const SATURDAY = "2027-01-09";

type Visits = {
  f: Fixture;
  orderId: string;
  crewId: string;
  otherCrewId: string;
  types: Record<string, string>;
};

async function withVisits(
  run: (v: Visits) => Promise<void>,
  order: { status?: string; tipo?: string } = {}
) {
  const f = await alwaysPostFixture();
  try {
    const orderId = `${f.prefix}-order`;
    const groupId = `${f.prefix}-group`;
    const crewId = `${f.prefix}-crew`;
    const otherCrewId = `${f.prefix}-crew2`;
    const types: Record<string, string> = {};
    await seed(f, async (trx) => {
      await sql`
        INSERT INTO "salesOrder" (id, "salesOrderId", "customerId", "currencyCode",
          "exchangeRate", "locationId", status, "customFields", "companyId", "createdBy")
        VALUES (${orderId}, 'PED-1', ${f.customerId}, 'USD', 1, ${f.locationId},
          ${order.status ?? "Ready"}::"salesOrderStatus",
          ${JSON.stringify({ tipo: order.tipo ?? "unico" })}::jsonb,
          ${f.companyId}, ${USER})`.execute(trx);
      await sql`INSERT INTO "group" (id, name, "companyId") VALUES (${groupId}, 'Crew', ${f.companyId})`.execute(trx);
      await sql`
        INSERT INTO "crew" (id, name, "groupId", "companyId", "createdBy") VALUES
          (${crewId}, 'Crew A', ${groupId}, ${f.companyId}, ${USER}),
          (${otherCrewId}, 'Crew B', NULL, ${f.companyId}, ${USER})`.execute(trx);
      for (const kind of ["Measurement", "Installation", "Service", "Delivery", "Pickup"]) {
        types[kind] = `${f.prefix}-${kind}`;
        await sql`
          INSERT INTO "serviceVisitType" (id, name, kind, "companyId", "createdBy")
          VALUES (${types[kind]}, ${kind}, ${kind}::"serviceVisitKind", ${f.companyId}, ${USER})`.execute(trx);
      }
    });
    await run({ f, orderId, crewId, otherCrewId, types });
  } finally {
    await f.cleanup();
  }
}

type VisitInput = {
  kind?: string;
  date?: string;
  slot?: string;
  crewId?: string | null;
  orderId?: string | null;
  status?: string;
  billable?: boolean;
  serviceJobId?: string | null;
  customerId?: string;
};

async function visit(v: Visits, input: VisitInput = {}): Promise<string> {
  const { rows } = await sql<{ id: string }>`
    INSERT INTO "serviceVisit" ("visitTypeId", "customerId", "visitDate", slot, "crewId",
      "salesOrderId", status, billable, "serviceJobId", "companyId", "createdBy")
    VALUES (${v.types[input.kind ?? "Service"]}, ${input.customerId ?? v.f.customerId},
      ${input.date ?? MONDAY}::date, ${input.slot ?? "Morning"}::"serviceVisitSlot",
      ${input.crewId === undefined ? v.crewId : input.crewId},
      ${input.orderId ?? null}, ${input.status ?? "Pending"}::"serviceVisitStatus",
      ${input.billable ?? false}, ${input.serviceJobId ?? null}, ${v.f.companyId}, ${USER})
    RETURNING id`.execute(v.f.db);
  return rows[0].id;
}

const move = (v: Visits, id: string, status: string, reason: string | null = null) =>
  sql`UPDATE "serviceVisit" SET status = ${status}::"serviceVisitStatus", reason = ${reason},
      "updatedBy" = ${USER} WHERE id = ${id} AND "companyId" = ${v.f.companyId}`.execute(v.f.db);

const complete = (v: Visits, id: string, validator: string = USER) =>
  sql`UPDATE "serviceVisit" SET status = 'Completed', "validatedBy" = ${validator},
      "validatedAt" = NOW(), "updatedBy" = ${validator}
      WHERE id = ${id} AND "companyId" = ${v.f.companyId}`.execute(v.f.db);

const piece = (v: Visits, id: string) =>
  sql`INSERT INTO "serviceVisitPiece" ("serviceVisitId", label, width, height, "companyId", "createdBy")
      VALUES (${id}, 'A', 1.5, 2.2, ${v.f.companyId}, ${USER})`.execute(v.f.db);

/** Walks a visit to To Validate. */
async function toValidate(v: Visits, id: string) {
  for (const status of ["Scheduled", "In Progress", "To Validate"]) await move(v, id, status);
}

databaseTest("V1 a crew takes one visit per half day", () =>
  withVisits(async (v) => {
    await visit(v);
    await expect(visit(v)).rejects.toThrow(/serviceVisit_crew_morning_key/);
    await visit(v, { slot: "Afternoon" });
    await visit(v, { crewId: v.otherCrewId });
    await visit(v, { crewId: null });
    await visit(v, { crewId: null });
  })
);

databaseTest("V2 a whole day takes both halves", () =>
  withVisits(async (v) => {
    await visit(v, { slot: "Day" });
    await expect(visit(v, { slot: "Morning" })).rejects.toThrow(/crew_morning/);
    await expect(visit(v, { slot: "Afternoon" })).rejects.toThrow(/crew_afternoon/);
    await visit(v, { date: TUESDAY, slot: "Afternoon" });
    await expect(visit(v, { date: TUESDAY, slot: "Day" })).rejects.toThrow(/crew_afternoon/);
  })
);

databaseTest("V3 a cancelled or not done visit frees its slot", () =>
  withVisits(async (v) => {
    const first = await visit(v);
    await move(v, first, "Cancelled", "client asked");
    const second = await visit(v);
    await move(v, second, "Scheduled");
    await move(v, second, "Not Done", "nobody home");
    await visit(v);
  })
);

databaseTest("V4 visits run Monday to Friday", () =>
  withVisits(async (v) => {
    await expect(visit(v, { date: SATURDAY })).rejects.toThrow(/weekday_check/);
  })
);

databaseTest("an installation requires an order for every writer", () =>
  withVisits(async (v) => {
    await expect(visit(v, { kind: "Installation" })).rejects.toThrow(
      /VISIT_ORDER_REQUIRED/
    );
    const service = await visit(v, { kind: "Service" });
    const measurement = await visit(v, { kind: "Measurement", slot: "Afternoon" });
    await expect(sql`UPDATE "serviceVisit" SET "visitTypeId" = ${v.types.Installation}
      WHERE id = ${measurement} AND "companyId" = ${v.f.companyId}`.execute(v.f.db))
      .rejects.toThrow(/VISIT_ORDER_REQUIRED/);
    await expect(sql`UPDATE "serviceVisit" SET "visitTypeId" = ${v.types.Installation}
      WHERE id = ${service} AND "companyId" = ${v.f.companyId}`.execute(v.f.db))
      .rejects.toThrow(/VISIT_ORDER_REQUIRED/);
    const installation = await visit(v, { kind: "Installation", orderId: v.orderId, date: TUESDAY });
    await expect(sql`UPDATE "serviceVisit" SET "salesOrderId" = NULL
      WHERE id = ${installation} AND "companyId" = ${v.f.companyId}`.execute(v.f.db))
      .rejects.toThrow(/VISIT_ORDER_REQUIRED/);
    await expect(sql`UPDATE "serviceVisitType" SET kind = 'Installation'
      WHERE id = ${v.types.Service} AND "companyId" = ${v.f.companyId}`.execute(v.f.db))
      .rejects.toThrow(/VISIT_ORDER_REQUIRED/);
  })
);

databaseTest("V5 one active installation per order", () =>
  withVisits(async (v) => {
    const first = await visit(v, { kind: "Installation", orderId: v.orderId });
    await expect(
      visit(v, { kind: "Installation", orderId: v.orderId, crewId: v.otherCrewId })
    ).rejects.toThrow(/VISIT_INSTALLATION_OPEN/);
    await move(v, first, "Cancelled", "moved");
    await visit(v, { kind: "Installation", orderId: v.orderId });
  })
);

databaseTest("V6 an open measurement blocks the installation", () =>
  withVisits(async (v) => {
    const toma = await visit(v, { kind: "Measurement", orderId: v.orderId });
    await visit(v, { kind: "Measurement", orderId: v.orderId, slot: "Afternoon" });
    await expect(
      visit(v, { kind: "Installation", orderId: v.orderId, crewId: v.otherCrewId })
    ).rejects.toThrow(/VISIT_MEASUREMENT_OPEN/);
    expect(toma).toBeTruthy();
  })
);

databaseTest("V7 an order in production is not installed", () =>
  withVisits(
    async (v) => {
      await expect(
        visit(v, { kind: "Installation", orderId: v.orderId })
      ).rejects.toThrow(/VISIT_ORDER_NOT_READY/);
      await visit(v, { kind: "Measurement", orderId: v.orderId });
    },
    { status: "In Production" }
  )
);

databaseTest("V7 a base order is not installed", () =>
  withVisits(
    async (v) => {
      await expect(
        visit(v, { kind: "Installation", orderId: v.orderId })
      ).rejects.toThrow(/VISIT_ORDER_NOT_READY/);
    },
    { tipo: "base" }
  )
);

databaseTest("V8 an authorized visit only, once the company asks for it", () =>
  withVisits(async (v) => {
    const free = await visit(v);
    await move(v, free, "Scheduled");

    await sql`INSERT INTO "approvalRule" ("documentType", enabled, "companyId", "createdBy")
      VALUES ('serviceVisit', true, ${v.f.companyId}, ${USER})`.execute(v.f.db);
    const id = await visit(v, { slot: "Afternoon" });
    await expect(move(v, id, "Scheduled")).rejects.toThrow(/VISIT_NOT_AUTHORIZED/);
    await sql`INSERT INTO "approvalRequest" ("documentType", "documentId", status, "requestedBy", "companyId", "createdBy")
      VALUES ('serviceVisit', ${id}, 'Pending', ${USER}, ${v.f.companyId}, ${USER})`.execute(v.f.db);
    await expect(move(v, id, "Scheduled")).rejects.toThrow(/VISIT_NOT_AUTHORIZED/);
    await sql`UPDATE "approvalRequest" SET status = 'Approved', "decisionBy" = ${USER}, "decisionAt" = NOW()
      WHERE "documentId" = ${id}`.execute(v.f.db);
    await move(v, id, "Scheduled");
  })
);

databaseTest("V9 a measurement or an installation closes with pieces", () =>
  withVisits(async (v) => {
    for (const [kind, slot] of [["Measurement", "Morning"], ["Installation", "Afternoon"]]) {
      const id = await visit(v, { kind, slot });
      await toValidate(v, id);
      await expect(complete(v, id)).rejects.toThrow(/VISIT_WITHOUT_PIECES/);
      await piece(v, id);
      await complete(v, id);
    }
    const service = await visit(v, { date: TUESDAY });
    await toValidate(v, service);
    await complete(v, service);
  })
);

databaseTest("V10 nobody validates the visit of their own crew", () =>
  withVisits(async (v) => {
    await sql`INSERT INTO "membership" ("groupId", "memberUserId")
      VALUES (${`${v.f.prefix}-group`}, ${USER})`.execute(v.f.db);
    const own = await visit(v);
    await toValidate(v, own);
    await expect(complete(v, own)).rejects.toThrow(/VISIT_OWN_CREW/);
    const other = await visit(v, { crewId: v.otherCrewId });
    await toValidate(v, other);
    await complete(v, other);
    await expect(
      sql`UPDATE "serviceVisit" SET status = 'Completed' WHERE id = ${own}`.execute(v.f.db)
    ).rejects.toThrow(/VISIT_NOT_VALIDATED/);
  })
);

databaseTest("V11 a completed visit and its pieces do not change", () =>
  withVisits(async (v) => {
    const id = await visit(v);
    await piece(v, id);
    await toValidate(v, id);
    await complete(v, id);
    await expect(move(v, id, "In Progress")).rejects.toThrow(/VISIT_CLOSED/);
    await expect(
      sql`UPDATE "serviceVisit" SET comment = 'x' WHERE id = ${id}`.execute(v.f.db)
    ).rejects.toThrow(/VISIT_CLOSED/);
    await expect(piece(v, id)).rejects.toThrow(/VISIT_CLOSED/);
    await expect(
      sql`DELETE FROM "serviceVisitPiece" WHERE "serviceVisitId" = ${id}`.execute(v.f.db)
    ).rejects.toThrow(/VISIT_CLOSED/);
  })
);

databaseTest("V12 not done and cancelled need a reason, and states go in order", () =>
  withVisits(async (v) => {
    const id = await visit(v);
    await expect(move(v, id, "Cancelled")).rejects.toThrow(/reason_check/);
    await expect(move(v, id, "Cancelled", "  ")).rejects.toThrow(/reason_check/);
    await expect(move(v, id, "Completed")).rejects.toThrow(/VISIT_TRANSITION/);
    await expect(move(v, id, "To Validate")).rejects.toThrow(/VISIT_TRANSITION/);
    await expect(visit(v, { status: "Completed", slot: "Afternoon" })).rejects.toThrow(
      /VISIT_STARTS_PENDING/
    );
    await move(v, id, "Scheduled");
    await expect(move(v, id, "Not Done")).rejects.toThrow(/reason_check/);
    await move(v, id, "Not Done", "nobody home");
  })
);

databaseTest("V13 only a billable visit opens a service job, one each", () =>
  withVisits(async (v) => {
    const jobId = `${v.f.prefix}-job`;
    await sql`INSERT INTO "serviceJob" (id, "serviceJobId", "customerId", "locationId", "companyId", "createdBy")
      VALUES (${jobId}, 'SJ-1', ${v.f.customerId}, ${v.f.locationId}, ${v.f.companyId}, ${USER})`.execute(v.f.db);
    await expect(visit(v, { serviceJobId: jobId })).rejects.toThrow(/serviceJob_check/);
    await visit(v, { serviceJobId: jobId, billable: true });
    await expect(
      visit(v, { serviceJobId: jobId, billable: true, slot: "Afternoon" })
    ).rejects.toThrow(/serviceVisit_serviceJobId_key/);
  })
);

databaseTest("V14 every state change is logged and the log is kept", () =>
  withVisits(async (v) => {
    const id = await visit(v);
    await move(v, id, "Scheduled");
    await move(v, id, "Not Done", "nobody home");
    const { rows } = await sql<{ fromStatus: string | null; status: string; reason: string | null; createdBy: string }>`
      SELECT "fromStatus", status, reason, "createdBy" FROM "serviceVisitEvent"
      WHERE "serviceVisitId" = ${id} ORDER BY "createdAt", "fromStatus" NULLS FIRST`.execute(v.f.db);
    expect(rows).toEqual([
      { fromStatus: null, status: "Pending", reason: null, createdBy: USER },
      { fromStatus: "Pending", status: "Scheduled", reason: null, createdBy: USER },
      { fromStatus: "Scheduled", status: "Not Done", reason: "nobody home", createdBy: USER }
    ]);
    await expect(
      sql`UPDATE "serviceVisitEvent" SET reason = 'x' WHERE "serviceVisitId" = ${id}`.execute(v.f.db)
    ).rejects.toThrow(/VISIT_LOG_IMMUTABLE/);
  })
);

databaseTest("V15 everything a visit points to is its customer's and company's", () =>
  withVisits(async (v) => {
    const other = `${v.f.prefix}-customer2`;
    await sql`INSERT INTO "customer" (id, "readableId", name, "companyId") VALUES (${other}, ${other}, ${`${other} name`}, ${v.f.companyId})`.execute(v.f.db);
    await expect(
      visit(v, { kind: "Measurement", orderId: v.orderId, customerId: other })
    ).rejects.toThrow(/VISIT_OTHER_CUSTOMER/);
    await expect(visit(v, { crewId: "nobody" })).rejects.toThrow(/crewId_fkey/);
  })
);
