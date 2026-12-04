// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import type { KyselyDatabase } from "@carbon/database/client";
import {
  DummyDriver,
  type CompiledQuery,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler
} from "kysely";
import { describe, expect, it } from "vitest";
import {
  assignUnattributedMachineTime,
  deleteWorkCenterDevice,
  dismissUnattributedMachineTime,
  getOeeProvider,
  postEndedMachineEvents,
  repairOeeWebhook,
  upsertWorkCenterDevice
} from "./oee.server";

// Every statement compiles for Postgres and returns no rows: "nothing matched".
function emptyDatabase() {
  const queries: CompiledQuery[] = [];
  const db = new Kysely<KyselyDatabase>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => new DummyDriver(),
      createIntrospector: (kysely) => new PostgresIntrospector(kysely),
      createQueryCompiler: () => new PostgresQueryCompiler()
    },
    log: (event) => {
      if (event.level === "query") queries.push(event.query);
    }
  });
  return { db, queries };
}

const client = null as never;

describe("dismissUnattributedMachineTime", () => {
  it("deletes only a stopped row of the company, and refuses when none matched", async () => {
    const { db, queries } = emptyDatabase();
    const result = await dismissUnattributedMachineTime(client, db, { companyId: "c1", unattributedMachineTimeId: "u1" });
    expect(result).toEqual({ error: "Machine time not found, or the machine is still running" });
    expect(queries).toHaveLength(1);
    expect(queries[0]!.sql).toBe(
      'delete from "unattributedMachineTime" where "id" = $1 and "companyId" = $2 and "endTime" is not null returning "id"'
    );
    expect(queries[0]!.parameters).toEqual(["u1", "c1"]);
  });
});

describe("assignUnattributedMachineTime", () => {
  it("refuses a row it cannot find under its lock, and writes nothing", async () => {
    const { db, queries } = emptyDatabase();
    const result = await assignUnattributedMachineTime(client, db, {
      companyId: "c1",
      userId: "u1",
      unattributedMachineTimeId: "m1",
      jobOperationId: "op1"
    });
    expect(result).toEqual({ data: null, error: "Machine time not found" });
    expect(queries.map((q) => q.sql)).toEqual([
      'select "id", "workCenterId", "startTime", "endTime" from "unattributedMachineTime" where "id" = $1 and "companyId" = $2 for update'
    ]);
  });
});

describe("deleteWorkCenterDevice", () => {
  it("locks the company's device and does nothing more when it is already unmapped", async () => {
    const { db, queries } = emptyDatabase();
    const result = await deleteWorkCenterDevice(client, db, {
      companyId: "c1",
      userId: "u1",
      integration: "sense",
      externalDeviceId: "d1"
    });
    expect(result).toEqual({ error: null });
    expect(queries.map((q) => q.sql)).toEqual([
      'select "id", "workCenterId" from "workCenterDevice" where "integration" = $1 and "externalDeviceId" = $2 and "companyId" = $3 for update'
    ]);
    expect(queries[0]!.parameters).toEqual(["sense", "d1", "c1"]);
  });
});

describe("upsertWorkCenterDevice", () => {
  it("refuses an integration with no provider adapter before any read", async () => {
    const { db, queries } = emptyDatabase();
    const result = await upsertWorkCenterDevice(client, db, {
      companyId: "c1",
      userId: "u1",
      integration: "sense",
      externalDeviceId: "d1",
      externalSiteId: null,
      siteTimezone: null,
      deviceName: "Press 1",
      workCenterId: "wc1"
    });
    expect(result).toEqual({ error: "This integration is not a machine monitoring provider" });
    expect(queries).toEqual([]);
  });
});

describe("postEndedMachineEvents", () => {
  it("reads nothing for no ended events", async () => {
    const { db, queries } = emptyDatabase();
    await postEndedMachineEvents(db, { companyId: "c1", userId: "system", productionEventIds: [] });
    expect(queries).toEqual([]);
  });

  it("reads each ended event once, skipping batch events", async () => {
    const { db, queries } = emptyDatabase();
    await postEndedMachineEvents(db, { companyId: "c1", userId: "system", productionEventIds: ["e1", "e1", "e2"] });
    expect(queries.map((q) => [q.sql, q.parameters])).toEqual([
      [
        'select "id" from "productionEvent" where "id" in ($1, $2) and "companyId" = $3 and "jobOperationBatchId" is null',
        ["e1", "e2", "c1"]
      ]
    ]);
  });
});

describe("the provider is off", () => {
  it("resolves no provider and repairs no webhook", async () => {
    expect(await getOeeProvider(client, "c1", "sense")).toEqual({
      data: null,
      error: "No machine monitoring provider is available for sense"
    });
    expect(await repairOeeWebhook("sense", "c1")).toBe(false);
  });
});
