// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { getCrewIdsOf } from "./visits.service";

it("loads every crew through the current-user RPC, including later pages", async () => {
  const crews = Array.from({ length: 1001 }, (_, index) => ({
    crewId: `crew-${String(index).padStart(4, "0")}`
  }));
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input
          : input.url
    );
    calls.push(url.pathname);
    const offset = Number(url.searchParams.get("offset") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? crews.length);
    return new Response(JSON.stringify(crews.slice(offset, offset + limit)), {
      headers: { "Content-Type": "application/json" }
    });
  };
  const client = createClient<Database>("http://localhost:54321", "anon", {
    global: { fetch }
  });
  const result = await getCrewIdsOf(client, "company-a");
  expect(result.error).toBeNull();
  expect(result.data).toHaveLength(1001);
  expect(result.data?.at(-1)).toBe("crew-1000");
  expect(
    calls.every((path) => path.endsWith("/rpc/service_visit_my_crew_ids"))
  ).toBe(true);
});
