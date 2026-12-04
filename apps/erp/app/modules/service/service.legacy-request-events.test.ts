// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { observeLegacyVisitEvents } from "./service.legacy-events";

const requestId = crypto.randomUUID();
const event = {
  id: crypto.randomUUID(),
  aggregate_kind: "request",
  aggregate_id: requestId,
  event_type: "request.submitted",
  from_status: null,
  to_status: "submitted",
  occurred_at: "2026-12-01T00:00:00Z"
};
function source(rows: (typeof event)[]) {
  return {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        in() {
          return this;
        },
        order() {
          return this;
        },
        async range() {
          return { data: rows, count: rows.length, error: null };
        }
      };
    }
  } as unknown as SupabaseClient;
}

it("observes only events belonging to supplied requests", async () => {
  expect(
    await observeLegacyVisitEvents(source([event]), {
      appointments: [],
      bookings: [],
      requests: [requestId]
    })
  ).toEqual({
    ok: true,
    events: [event],
    coverageProven: false,
    reason: "source_not_fenced"
  });
  expect(
    await observeLegacyVisitEvents(
      source([{ ...event, aggregate_id: crypto.randomUUID() }]),
      {
        appointments: [],
        bookings: [],
        requests: [requestId]
      }
    )
  ).toEqual({ ok: false, reason: "incomplete" });
  expect(
    await observeLegacyVisitEvents(source([event, event]), {
      appointments: [],
      bookings: [],
      requests: [requestId]
    })
  ).toEqual({ ok: false, reason: "incomplete" });
});
