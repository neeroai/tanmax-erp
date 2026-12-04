// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

type Projection = Database["public"]["Tables"]["demandProjection"]["Insert"];

export async function deleteDemandProjections(
  client: SupabaseClient<Database>,
  args: {
    itemId: string;
    locationId: string;
    companyId: string;
    futurePeriodIds: string[];
  }
) {
  if (!args.futurePeriodIds.length) return { data: [], error: null };
  return client
    .from("demandProjection")
    .delete()
    .eq("companyId", args.companyId)
    .eq("itemId", args.itemId)
    .eq("locationId", args.locationId)
    .in("periodId", args.futurePeriodIds)
    .select("id");
}

export async function upsertDemandProjections(
  client: SupabaseClient<Database>,
  rows: Projection[]
) {
  if (!rows.length) return { data: [], error: null };
  const zero = rows.filter((row) => (row.forecastQuantity ?? 0) === 0);
  const positive = rows.filter((row) => (row.forecastQuantity ?? 0) !== 0);
  const groups = new Map<string, Projection[]>();
  for (const row of zero) {
    const key = JSON.stringify([row.companyId, row.itemId, row.locationId]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const first = group[0]!;
    const result = await deleteDemandProjections(client, {
      companyId: first.companyId,
      itemId: first.itemId,
      locationId: first.locationId,
      futurePeriodIds: group.map((row) => row.periodId)
    });
    if (result.error) return result;
  }
  if (!positive.length) return { data: [], error: null };
  return client
    .from("demandProjection")
    .upsert(positive, { onConflict: "itemId,locationId,periodId,companyId" })
    .select("id");
}
