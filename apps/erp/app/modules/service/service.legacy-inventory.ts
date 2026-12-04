// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const booking = z.object({
  id: z.uuid(),
  status: z.enum([
    "tentative",
    "scheduled",
    "dispatched",
    "traveling",
    "on_site",
    "completed",
    "cancelled",
    "no_show",
    "rescheduled",
    "expired"
  ]),
  version: z.number().int().nonnegative(),
  replaces_booking_id: z.uuid().nullable(),
  assignments: z
    .array(
      z.object({
        id: z.uuid(),
        resource_id: z.uuid(),
        role: z.string().min(1),
        is_primary: z.boolean(),
        slot: z.string().min(1),
        blocks_capacity: z.boolean(),
        resource: z.object({
          empresa_id: z.uuid().nullable(),
          kind: z.enum([
            "person",
            "crew",
            "contractor",
            "vehicle",
            "equipment",
            "facility"
          ])
        })
      })
    )
    .max(999),
  assignmentCount: z
    .array(z.object({ count: z.number().int().nonnegative() }))
    .length(1)
});

const appointment = z.object({
  id: z.uuid(),
  empresa_id: z.uuid(),
  estado: z.enum([
    "propuesta",
    "agendada",
    "en_ruta",
    "en_sitio",
    "completada",
    "cancelada",
    "no_show"
  ]),
  work_status: z.enum([
    "draft",
    "ready",
    "in_progress",
    "pending_review",
    "completed",
    "cancelled"
  ]),
  authorization_status: z.enum([
    "not_required",
    "pending",
    "approved",
    "rejected",
    "revoked"
  ]),
  version: z.number().int().nonnegative(),
  bookings: z.array(booking).max(999),
  bookingCount: z
    .array(z.object({ count: z.number().int().nonnegative() }))
    .length(1)
});

const activeBookings = new Set([
  "tentative",
  "scheduled",
  "dispatched",
  "traveling",
  "on_site"
]);

/** A diagnostic observation, never an import decision or a cutover certificate.
 * Pages are not a transactional snapshot while the source still has writers. */
export async function observeLegacyAppointments(
  legacy: SupabaseClient,
  legacyCompanyId: string
) {
  const pageSize = 500;
  const maximum = 10000;
  const maximumChildren = 50000;
  const sourceIds = new Set<string>();
  const bookingIds = new Set<string>();
  const assignmentIds = new Set<string>();
  const rows: Array<z.infer<typeof appointment>> = [];
  let expected: number | null = null;
  for (let offset = 0; offset < maximum; offset += pageSize) {
    const page = await legacy
      .from("citas")
      .select(
        "id,empresa_id,estado,work_status,authorization_status,version,bookings:cita_reservas(id,status,version,replaces_booking_id,assignments:cita_asignaciones(id,resource_id,role,is_primary,slot,blocks_capacity,resource:recursos_agendables!inner(empresa_id,kind)),assignmentCount:cita_asignaciones(count)),bookingCount:cita_reservas(count)",
        { count: "exact" }
      )
      .eq("empresa_id", legacyCompanyId)
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (page.error || page.count === null || !page.data)
      return { ok: false as const, reason: "unavailable" as const };
    if (expected === null) expected = page.count;
    if (
      expected > maximum ||
      page.count !== expected ||
      page.data.length !== Math.min(pageSize, expected - offset)
    )
      return { ok: false as const, reason: "incomplete" as const };
    for (const value of page.data) {
      const parsed = appointment.safeParse(value);
      if (!parsed.success)
        return { ok: false as const, reason: "incomplete" as const };
      const item = parsed.data;
      if (
        item.empresa_id.toLowerCase() !== legacyCompanyId.toLowerCase() ||
        sourceIds.has(item.id.toLowerCase()) ||
        item.bookingCount[0].count !== item.bookings.length
      )
        return { ok: false as const, reason: "incomplete" as const };
      sourceIds.add(item.id.toLowerCase());
      for (const itemBooking of item.bookings) {
        if (bookingIds.has(itemBooking.id.toLowerCase()))
          return { ok: false as const, reason: "incomplete" as const };
        bookingIds.add(itemBooking.id.toLowerCase());
        if (bookingIds.size > maximumChildren)
          return { ok: false as const, reason: "incomplete" as const };
        if (
          itemBooking.assignmentCount[0].count !==
          itemBooking.assignments.length
        )
          return { ok: false as const, reason: "incomplete" as const };
        for (const assignment of itemBooking.assignments) {
          if (
            assignmentIds.has(assignment.id.toLowerCase()) ||
            (assignment.resource.empresa_id !== null &&
              assignment.resource.empresa_id.toLowerCase() !==
                legacyCompanyId.toLowerCase())
          )
            return { ok: false as const, reason: "incomplete" as const };
          assignmentIds.add(assignment.id.toLowerCase());
          if (assignmentIds.size > maximumChildren)
            return { ok: false as const, reason: "incomplete" as const };
        }
      }
      rows.push(item);
    }
    if (rows.length === expected) break;
  }
  if (expected === null || rows.length !== expected)
    return { ok: false as const, reason: "incomplete" as const };
  return {
    ok: true as const,
    appointments: rows.map(({ bookingCount: _count, ...item }) => ({
      ...item,
      observations: [
        ...((item.estado === "cancelada" || item.estado === "no_show") &&
        item.work_status === "in_progress"
          ? ["terminal_general_state_with_work_in_progress"]
          : []),
        ...(item.estado === "agendada" &&
        !item.bookings.some((b) => activeBookings.has(b.status))
          ? ["scheduled_general_state_without_active_booking"]
          : [])
      ]
    })),
    bookingCount: bookingIds.size,
    assignmentCount: assignmentIds.size,
    coverageProven: false as const,
    reason: "source_not_fenced" as const
  };
}
