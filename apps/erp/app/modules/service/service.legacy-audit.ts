// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { observeLegacyVisitEvents } from "./service.legacy-events";
import { observeLegacyAppointmentInventory } from "./service.service";

/** Internal diagnostic: event IDs come exclusively from the authorized company
 * inventory. Neither this read nor its contents certify a fenced source. */
export async function observeLegacyAppointmentHistory(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  input: unknown,
  readInventory = observeLegacyAppointmentInventory
) {
  const inventory = await readInventory(ctx, legacy, input);
  if (!inventory.ok) return inventory;
  const events = await observeLegacyVisitEvents(legacy, {
    appointments: inventory.appointments.map((item) => item.id),
    bookings: inventory.appointments.flatMap((item) =>
      item.bookings.map((booking) => booking.id)
    )
  });
  if (!events.ok) return events;
  return { ...inventory, events: events.events };
}
