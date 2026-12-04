// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { expect } from "vitest";
import { getServiceJobAssignmentsRange } from "../../app/modules/service/service.service";
import { agendaPeriod } from "../../app/modules/service/ui/Visits/agenda-period";
import { alwaysPostFixture, seed, USER } from "./fixtures/always-post";
import { databaseTest } from "./fixtures/local-database";

databaseTest("monthly service assignments include weekends and exclude other companies", async () => {
  const company = await alwaysPostFixture();
  const other = await alwaysPostFixture();
  try {
    for (const f of [company, other]) {
      await seed(f, async (trx) => {
        await sql`INSERT INTO "serviceJob" (id,"serviceJobId","customerId","locationId","companyId","createdBy")
          VALUES (${`${f.prefix}-job`},'SJ-SYNTHETIC',${f.customerId},${f.locationId},${f.companyId},${USER})`.execute(trx);
        await sql`INSERT INTO "serviceJobAssignment" (id,"companyId","serviceJobId","employeeId","scheduledDate","createdBy") VALUES
          (${`${f.prefix}-saturday`},${f.companyId},${`${f.prefix}-job`},${USER},'2027-02-06',${USER}),
          (${`${f.prefix}-sunday`},${f.companyId},${`${f.prefix}-job`},${USER},'2027-02-07',${USER}),
          (${`${f.prefix}-outside`},${f.companyId},${`${f.prefix}-job`},${USER},'2027-03-15',${USER})`.execute(trx);
      });
    }
    const client = createClient<Database>("http://127.0.0.1:39871", "synthetic-key", {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.delete("authorization");
        headers.delete("apikey");
        return fetch(String(input).replace("/rest/v1/", "/"), { ...init, headers });
      } }
    });
    const period = agendaPeriod("month", "2027-02-15");
    const result = await getServiceJobAssignmentsRange(client, company.companyId, {
      startDate: period.days[0]!, endDate: period.days.at(-1)!
    });
    expect(result.error).toBeNull();
    expect(result.data?.map((item) => item.id)).toEqual([`${company.prefix}-saturday`, `${company.prefix}-sunday`]);
  } finally {
    await company.cleanup();
    await other.cleanup();
  }
});
