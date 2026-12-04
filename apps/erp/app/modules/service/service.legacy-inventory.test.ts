// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { observeLegacyAppointments } from "./service.legacy-inventory";

const company = "00000000-0000-4000-8000-000000000001";
const appointmentId = "00000000-0000-4000-8000-000000000002";
const bookingId = "00000000-0000-4000-8000-000000000003";
const record = {
  id: appointmentId,
  empresa_id: company,
  estado: "cancelada",
  work_status: "in_progress",
  authorization_status: "approved",
  version: 1,
  bookings: [
    {
      id: bookingId,
      status: "cancelled",
      version: 2,
      replaces_booking_id: null,
      assignments: [
        {
          id: crypto.randomUUID(),
          resource_id: crypto.randomUUID(),
          role: "primary",
          is_primary: true,
          slot: '["2027-01-04 09:00:00+00","2027-01-04 10:00:00+00")',
          blocks_capacity: false,
          resource: { empresa_id: null, kind: "person" }
        }
      ],
      assignmentCount: [{ count: 1 }]
    }
  ],
  bookingCount: [{ count: 1 }]
};
function source(rows: unknown[], count = rows.length) {
  return {
    from() {
      return {
        select() {
          return this;
        },
        eq() {
          return this;
        },
        order() {
          return this;
        },
        async range(start: number, end: number) {
          return { data: rows.slice(start, end + 1), count, error: null };
        }
      };
    }
  } as unknown as SupabaseClient;
}

describe("legacy appointment inventory", () => {
  it("reports conflicting source facts without choosing a state or claiming a consistent snapshot", async () => {
    const result = await observeLegacyAppointments(source([record]), company);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unexpected refusal");
    expect(result.coverageProven).toBe(false);
    expect(result.bookingCount).toBe(1);
    expect(result.assignmentCount).toBe(1);
    expect(result.appointments[0].work_status).toBe("in_progress");
    expect(result.appointments[0].estado).toBe("cancelada");
    expect(result.appointments[0].observations).toEqual([
      "terminal_general_state_with_work_in_progress"
    ]);
  });
  it("retains historical bookings and flags a scheduled appointment without active bookings", async () => {
    const result = await observeLegacyAppointments(
      source([{ ...record, estado: "agendada", work_status: "ready" }]),
      company
    );
    expect(result.ok && result.appointments[0].observations).toEqual([
      "scheduled_general_state_without_active_booking"
    ]);
    expect(result.ok && result.appointments[0].bookings[0].status).toBe(
      "cancelled"
    );
  });
  it("refuses incomplete embeds, duplicate records, foreign companies and incomplete pages", async () => {
    for (const data of [
      source([{ ...record, bookingCount: [{ count: 2 }] }]),
      source([
        {
          ...record,
          bookings: [{ ...record.bookings[0], assignmentCount: [{ count: 2 }] }]
        }
      ]),
      source([record, record]),
      source([record, { ...record, id: crypto.randomUUID() }]),
      source([
        {
          ...record,
          bookings: [
            {
              ...record.bookings[0],
              assignments: [
                {
                  ...record.bookings[0].assignments[0],
                  resource: { empresa_id: crypto.randomUUID(), kind: "person" }
                }
              ]
            }
          ]
        }
      ]),
      source([
        { ...record, empresa_id: "00000000-0000-4000-8000-000000000004" }
      ]),
      source([record], 2)
    ])
      expect(await observeLegacyAppointments(data, company)).toEqual({
        ok: false,
        reason: "incomplete"
      });
  });
  it("reads every counted page, including appointments without a booking", async () => {
    const rows = Array.from({ length: 501 }, () => ({
      ...record,
      id: crypto.randomUUID(),
      bookings: [],
      bookingCount: [{ count: 0 }]
    }));
    const result = await observeLegacyAppointments(source(rows), company);
    expect(result.ok && result.appointments).toHaveLength(501);
    expect(result.ok && result.bookingCount).toBe(0);
  });
});
