// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { observeLegacyVisitEvents } from "./service.legacy-events";
import { observeLegacyRequestInventory } from "./service.service";

/** Request events are selected only from the same authorized tenant inventory. */
export async function observeLegacyRequestHistory(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  input: unknown,
  readInventory = observeLegacyRequestInventory
) {
  const inventory = await readInventory(ctx, legacy, input);
  if (!inventory.ok) return inventory;
  const events = await observeLegacyVisitEvents(legacy, {
    appointments: [],
    bookings: [],
    requests: inventory.requests.map((item) => item.id)
  });
  if (!events.ok) return events;
  return { ...inventory, events: events.events };
}
