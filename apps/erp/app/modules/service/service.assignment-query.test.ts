// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { getServiceJobAssignmentsRange } from "./service.service";

it("requests all company assignments in date order even when the server caps each page", async () => {
  const seen: URL[] = [];
  const client = createClient<Database>(
    "https://synthetic.invalid",
    "synthetic-key",
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: async (input, init) => {
          const url = new URL(String(input));
          seen.push(url);
          expect(new Headers(init?.headers).get("prefer")).toContain(
            "count=exact"
          );
          const offset = Number(url.searchParams.get("offset") ?? "0");
          return new Response(
            JSON.stringify([{ id: offset === 0 ? "first" : "second" }]),
            {
              status: 206,
              headers: {
                "content-type": "application/json",
                "content-range": `${offset}-${offset}/2`
              }
            }
          );
        }
      }
    }
  );
  const result = await getServiceJobAssignmentsRange(client, "company-1", {
    startDate: "2027-01-01",
    endDate: "2027-02-11",
    locationId: "location-1"
  });
  expect(result.data?.map((item) => item.id)).toEqual(["first", "second"]);
  expect(result.error).toBeNull();
  expect(seen).toHaveLength(2);
  for (const url of seen) {
    expect(url.searchParams.get("companyId")).toBe("eq.company-1");
    expect(url.searchParams.getAll("scheduledDate")).toEqual([
      "gte.2027-01-01",
      "lte.2027-02-11"
    ]);
    expect(url.searchParams.get("serviceJob.locationId")).toBe("eq.location-1");
    expect(url.searchParams.get("order")).toBe(
      "scheduledDate.asc,createdAt.asc,id.asc"
    );
  }
});
