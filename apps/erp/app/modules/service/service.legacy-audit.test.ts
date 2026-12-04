// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { observeLegacyAppointmentHistory } from "./service.legacy-audit";

// The legacy source as rows by event kind: it keeps what was asked of it, so
// the test reads which ids reached the source.
function source(
  events: Array<{ aggregate_kind: string; aggregate_id: string }> = []
) {
  const asked: Array<{ kind: unknown; ids: unknown }> = [];
  const client = {
    from() {
      let kind: unknown;
      let ids: unknown;
      const query = {
        select: () => query,
        eq(_column: string, value: unknown) {
          kind = value;
          return query;
        },
        in(_column: string, value: unknown) {
          ids = value;
          return query;
        },
        order: () => query,
        async range() {
          asked.push({ kind, ids });
          const rows = events.filter(
            (event) =>
              event.aggregate_kind === kind &&
              (ids as string[]).includes(event.aggregate_id)
          );
          return { data: rows, count: rows.length, error: null };
        }
      };
      return query;
    }
  } as unknown as SupabaseClient;
  return { client, asked };
}

it("does not read source events when the tenant inventory is forbidden", async () => {
  const legacy = source();
  const result = await observeLegacyAppointmentHistory(
    {} as ServiceContext,
    legacy.client,
    {},
    async () => ({ ok: false, reason: "forbidden" })
  );
  expect(result).toEqual({ ok: false, reason: "forbidden" });
  expect(legacy.asked).toEqual([]);
});

it("uses only appointment and booking IDs returned by the authorized inventory", async () => {
  const appointment = crypto.randomUUID();
  const booking = crypto.randomUUID();
  const legacy = source();
  await observeLegacyAppointmentHistory(
    {} as ServiceContext,
    legacy.client,
    { ids: ["untrusted-id"] },
    async () =>
      ({
        ok: true,
        appointments: [{ id: appointment, bookings: [{ id: booking }] }],
        coverageProven: false,
        reason: "source_not_fenced"
      }) as never
  );
  expect(legacy.asked).toEqual([
    { kind: "cita", ids: [appointment] },
    { kind: "booking", ids: [booking] }
  ]);
});
