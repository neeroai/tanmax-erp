// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { observeLegacyVisitEvents } from "./service.legacy-events";

const appointment = crypto.randomUUID();
const booking = crypto.randomUUID();
function sourceEvent(kind: "cita" | "booking", aggregate: string) {
  return {
    id: crypto.randomUUID(),
    aggregate_kind: kind,
    aggregate_id: aggregate,
    event_type: "status.changed",
    from_status: "ready",
    to_status: "completed",
    occurred_at: "2026-12-01T00:00:00Z"
  };
}
function source(
  rows: ReturnType<typeof sourceEvent>[],
  forceRows = false,
  countOverride?: number
) {
  return {
    from() {
      let kind = "";
      let ids: string[] = [];
      return {
        select() {
          return this;
        },
        eq(_key: string, value: string) {
          kind = value;
          return this;
        },
        in(_key: string, value: string[]) {
          ids = value;
          return this;
        },
        order() {
          return this;
        },
        async range(start: number, end: number) {
          const selected = forceRows
            ? rows
            : rows.filter(
                (row) =>
                  row.aggregate_kind === kind && ids.includes(row.aggregate_id)
              );
          return {
            data: selected.slice(start, end + 1),
            count: countOverride ?? selected.length,
            error: null
          };
        }
      };
    }
  } as unknown as SupabaseClient;
}

describe("legacy visit event observation", () => {
  it("collects only the supplied appointment and booking histories without certifying them", async () => {
    const appointmentEvent = sourceEvent("cita", appointment);
    const bookingEvent = sourceEvent("booking", booking);
    const result = await observeLegacyVisitEvents(
      source([
        appointmentEvent,
        bookingEvent,
        sourceEvent("cita", crypto.randomUUID())
      ]),
      { appointments: [appointment], bookings: [booking] }
    );
    expect(result).toEqual({
      ok: true,
      events: [appointmentEvent, bookingEvent],
      coverageProven: false,
      reason: "source_not_fenced"
    });
  });
  it("refuses an event outside the supplied scope and duplicated event or source identities", async () => {
    const unrelated = sourceEvent("cita", crypto.randomUUID());
    expect(
      await observeLegacyVisitEvents(source([unrelated], true), {
        appointments: [appointment],
        bookings: []
      })
    ).toEqual({ ok: false, reason: "incomplete" });
    const duplicate = sourceEvent("cita", appointment);
    expect(
      await observeLegacyVisitEvents(source([duplicate, duplicate]), {
        appointments: [appointment],
        bookings: []
      })
    ).toEqual({ ok: false, reason: "incomplete" });
    expect(
      await observeLegacyVisitEvents(source([]), {
        appointments: [appointment, appointment],
        bookings: []
      })
    ).toEqual({ ok: false, reason: "incomplete" });
    expect(
      await observeLegacyVisitEvents(source([duplicate], false, 2), {
        appointments: [appointment],
        bookings: []
      })
    ).toEqual({ ok: false, reason: "incomplete" });
  });
  it("collects every counted page", async () => {
    const rows = Array.from({ length: 501 }, () =>
      sourceEvent("cita", appointment)
    );
    const result = await observeLegacyVisitEvents(source(rows), {
      appointments: [appointment],
      bookings: []
    });
    expect(result.ok && result.events).toHaveLength(501);
  });
});
