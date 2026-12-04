// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { expect } from "vitest";
import { matchConfiguredVisitSlot } from "../../app/modules/service/service.service";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("configured slots require the exact company-local interval", async () => {
  const f = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  try {
    await seed(f, async (trx) => {
      await sql`INSERT INTO "serviceVisitSlotConfiguration"
        ("companyId", timezone, "morningStart", "morningEnd", "afternoonStart", "afternoonEnd", "dayStart", "dayEnd", "createdBy")
        VALUES (${f.companyId}, 'America/Mexico_City', '09:00', '13:00', '14:00', '18:00', '09:00', '18:00', ${USER})`.execute(trx);
    });
    const values = { companyId: f.companyId, timezone: "America/Mexico_City", startsAt: "2027-01-04T15:00:00Z", endsAt: "2027-01-04T19:00:00Z" };
    expect(await matchConfiguredVisitSlot(f.db, values)).toEqual({ visitDate: "2027-01-04", slot: "Morning" });
    expect(await matchConfiguredVisitSlot(f.db, { ...values, endsAt: "2027-01-05T00:00:00Z" }))
      .toEqual({ visitDate: "2027-01-04", slot: "Day" });
    expect(await matchConfiguredVisitSlot(f.db, { ...values, endsAt: "2027-01-04T19:01:00Z" })).toBeNull();
    expect(await matchConfiguredVisitSlot(f.db, { ...values, timezone: "UTC" })).toBeNull();
    expect(await matchConfiguredVisitSlot(f.db, { ...values, companyId: other.companyId })).toBeNull();
    await sql`UPDATE "serviceVisitSlotConfiguration" SET timezone = 'America/New_York',
      "morningStart" = '02:30', "morningEnd" = '04:00', "afternoonStart" = '04:30', "afternoonEnd" = '05:00',
      "dayStart" = '02:30', "dayEnd" = '05:00' WHERE "companyId" = ${f.companyId}`.execute(f.db);
    expect(await matchConfiguredVisitSlot(f.db, { companyId: f.companyId, timezone: "America/New_York", startsAt: "2027-03-14T07:30:00Z", endsAt: "2027-03-14T08:00:00Z" })).toBeNull();
  } finally {
    await other.cleanup();
    await f.cleanup();
  }
});
