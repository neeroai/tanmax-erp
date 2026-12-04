// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  fieldSteps,
  getRoute,
  reportVisit,
  stepColumns,
  visitFolder
} from "./visits.service";

describe("fieldSteps", () => {
  it("starts a scheduled visit, then arrives, then finishes it", () => {
    expect(fieldSteps({ status: "Scheduled", arrivedAt: null })).toEqual([
      "start",
      "notDone"
    ]);
    expect(fieldSteps({ status: "In Progress", arrivedAt: null })).toEqual([
      "arrive",
      "notDone"
    ]);
    expect(
      fieldSteps({ status: "In Progress", arrivedAt: "2026-12-02T15:00:00Z" })
    ).toEqual(["finish", "notDone"]);
  });

  it("offers nothing once the visit left the field", () => {
    for (const status of [
      "Pending",
      "To Validate",
      "Completed",
      "Not Done",
      "Cancelled"
    ] as const) {
      expect(fieldSteps({ status, arrivedAt: null })).toEqual([]);
    }
  });
});

describe("stepColumns", () => {
  it("keeps the reason only when it was not done", () => {
    expect(stepColumns("notDone", "Nobody home")).toEqual({
      status: "Not Done",
      reason: "Nobody home"
    });
    expect(stepColumns("start", "x")).not.toHaveProperty("reason");
    expect(stepColumns("arrive", null)).not.toHaveProperty("status");
  });
});

it("keeps the files of a visit in its company's folder", () => {
  expect(visitFolder("c1", "v1")).toBe("c1/service-visit/v1");
});

it("keeps the first arrival when two field clients report it", async () => {
  const row: {
    id: string;
    companyId: string;
    status: string;
    arrivedAt: string | null;
  } = {
    id: "visit1",
    companyId: "company1",
    status: "In Progress",
    arrivedAt: null
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input
          : input.url
    );
    if (url.pathname.endsWith("/rpc/service_visit_field_action")) {
      const call = JSON.parse(String(init?.body)) as {
        p_company_id: string;
        p_visit_id: string;
        p_action: string;
        p_data: { from: string; step: string };
      };
      const matches =
        call.p_company_id === row.companyId &&
        call.p_visit_id === row.id &&
        call.p_action === "report" &&
        call.p_data.from === row.status &&
        call.p_data.step === "arrive" &&
        row.arrivedAt === null;
      if (matches) row.arrivedAt = new Date().toISOString();
      return new Response(JSON.stringify(matches), {
        headers: { "Content-Type": "application/json" }
      });
    }
    const matches =
      url.searchParams.get("id") === `eq.${row.id}` &&
      url.searchParams.get("companyId") === `eq.${row.companyId}` &&
      url.searchParams.get("status") === `eq.${row.status}` &&
      (url.searchParams.get("arrivedAt") !== "is.null" ||
        row.arrivedAt === null);
    if (matches)
      row.arrivedAt = (
        JSON.parse(String(init?.body)) as { arrivedAt: string }
      ).arrivedAt;
    return new Response(JSON.stringify(matches ? [{ id: row.id }] : []), {
      headers: { "Content-Type": "application/json" }
    });
  };
  const client = createClient<Database>("http://localhost:54321", "anon", {
    global: { fetch }
  });
  const args = {
    companyId: "company1",
    visitId: "visit1",
    userId: "worker1",
    from: "In Progress" as const,
    step: "arrive" as const,
    reason: null
  };
  const first = await reportVisit(client, args);
  const firstArrival = row.arrivedAt;
  const second = await reportVisit(client, { ...args, userId: "worker2" });
  expect(first.error).toBeNull();
  expect(first.data).toEqual({ id: "visit1" });
  expect(firstArrival).not.toBeNull();
  expect(second.error).toBeNull();
  expect(second.data).toBeNull();
  expect(row.arrivedAt).toBe(firstArrival);
});

it("shows every open assigned visit, including dates beyond a week and a second page", async () => {
  const rows = [
    {
      id: "overdue",
      companyId: "c1",
      crewId: "crew1",
      status: "In Progress",
      visitDate: "2026-11-01",
      slot: "AM"
    },
    ...Array.from({ length: 1001 }, (_, index) => ({
      id: `future-${String(index).padStart(4, "0")}`,
      companyId: "c1",
      crewId: "crew1",
      status: "Scheduled",
      visitDate: "2027-01-01",
      slot: "AM"
    })),
    {
      id: "other-company",
      companyId: "c2",
      crewId: "crew1",
      status: "Scheduled",
      visitDate: "2027-01-01",
      slot: "AM"
    },
    {
      id: "other-crew",
      companyId: "c1",
      crewId: "crew2",
      status: "Scheduled",
      visitDate: "2027-01-01",
      slot: "AM"
    },
    {
      id: "completed",
      companyId: "c1",
      crewId: "crew1",
      status: "Completed",
      visitDate: "2027-01-01",
      slot: "AM"
    }
  ];
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input
          : input.url
    );
    const matches = rows.filter((row) => {
      const contains = (column: string, value: string) =>
        (url.searchParams.get(column) ?? "")
          .replaceAll('"', "")
          .slice(4, -1)
          .split(",")
          .includes(value);
      const until = url.searchParams.get("visitDate");
      return (
        url.searchParams.get("companyId") === `eq.${row.companyId}` &&
        contains("crewId", row.crewId) &&
        contains("status", row.status) &&
        (!until || row.visitDate <= until.slice(4))
      );
    });
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? matches.length);
    return new Response(JSON.stringify(matches.slice(offset, offset + limit)), {
      headers: { "Content-Type": "application/json" }
    });
  };
  const client = createClient<Database>("http://localhost:54321", "anon", {
    global: { fetch }
  });

  const result = await getRoute(client, "c1", ["crew1"]);

  expect(result.error).toBeNull();
  expect(result.data?.length).toBe(1002);
  expect(result.data?.at(0)?.id).toBe("overdue");
  expect(result.data?.at(-1)?.id).toBe("future-1000");
});
