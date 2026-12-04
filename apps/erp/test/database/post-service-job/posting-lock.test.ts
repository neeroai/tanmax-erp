// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { expect } from "vitest";
import { databaseTest } from "../fixtures/local-database";
import { serviceJobFixture } from "../fixtures/service-job";

type Fixture = Awaited<ReturnType<typeof serviceJobFixture>>;

// While another system keeps the books the database refuses every ledger
// insert, so the clock and service time must save without posting.
async function lock(f: Fixture) {
  await f.db
    .updateTable("companySettings")
    .set({ postingLocked: true, serviceLaborCostRate: null })
    .where("id", "=", f.companyId)
    .execute();
}

async function ledgerCounts(f: Fixture) {
  const count = async (table: "journalLine" | "itemLedger" | "costLedger") => {
    const row = await f.db
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<string>().as("n"))
      .where("companyId", "=", f.companyId)
      .executeTakeFirstOrThrow();
    return Number(row.n);
  };
  return {
    journalLine: await count("journalLine"),
    itemLedger: await count("itemLedger"),
    costLedger: await count("costLedger")
  };
}

async function jobFor(f: Fixture, coverage: "Billable" | "Warranty" = "Billable") {
  const { locationId } = await f.addStockedItem("unit", {
    quantity: 1,
    unitCost: 10
  });
  return f.addJob({ locationId, coverage });
}

databaseTest(
  "a locked company saves the time entry, writes no journal and leaves it unrated",
  async () => {
    const f = await serviceJobFixture();
    try {
      const job = await jobFor(f);
      const entry = await f.addTime(job.id, { hours: 1.5 });
      await lock(f);
      const before = await ledgerCounts(f);

      const posted = await f.postServiceJob({
        action: "post-time",
        serviceJobId: job.id
      });

      expect(posted.error).toBeNull();
      expect(await ledgerCounts(f)).toEqual(before);
      const row = await f.db
        .selectFrom("serviceJobTime")
        .select(["hours", "unitCost"])
        .where("id", "=", entry.id)
        .executeTakeFirstOrThrow();
      expect(Number(row.hours)).toBe(1.5);
      expect(row.unitCost).toBeNull();
    } finally {
      await f.cleanup();
    }
  }
);

databaseTest("a locked company changes coverage with no journal", async () => {
  const f = await serviceJobFixture();
  try {
    const job = await jobFor(f, "Warranty");
    await f.addTime(job.id, { hours: 1 });
    await lock(f);
    const before = await ledgerCounts(f);

    const changed = await f.postServiceJob({
      action: "set-coverage",
      serviceJobId: job.id,
      coverage: "Billable"
    });

    expect(changed.error).toBeNull();
    expect(await ledgerCounts(f)).toEqual(before);
    const header = await f.db
      .selectFrom("serviceJob")
      .select("coverage")
      .where("id", "=", job.id)
      .executeTakeFirstOrThrow();
    expect(header.coverage).toBe("Billable");
  } finally {
    await f.cleanup();
  }
});

databaseTest("a locked company completes a job moving no inventory", async () => {
  const f = await serviceJobFixture();
  try {
    const job = await jobFor(f);
    await f.addTime(job.id, { hours: 1 });
    await lock(f);
    const before = await ledgerCounts(f);

    const completed = await f.postServiceJob({
      action: "complete",
      serviceJobId: job.id
    });

    expect(completed.error).toBeNull();
    expect(await ledgerCounts(f)).toEqual(before);
    const header = await f.db
      .selectFrom("serviceJob")
      .select("status")
      .where("id", "=", job.id)
      .executeTakeFirstOrThrow();
    expect(header.status).toBe("Completed");
  } finally {
    await f.cleanup();
  }
});

databaseTest("an unlocked company still journals the same entry", async () => {
  const f = await serviceJobFixture();
  try {
    const job = await jobFor(f);
    await f.addTime(job.id, { hours: 1.5 });

    const posted = await f.postServiceJob({
      action: "post-time",
      serviceJobId: job.id
    });

    expect(posted.error).toBeNull();
    expect(await f.journalLines(posted.data?.journalId as string)).toEqual([
      [f.account("cost-of-service"), 60],
      [f.account("labor-absorption"), -60]
    ]);
  } finally {
    await f.cleanup();
  }
});
