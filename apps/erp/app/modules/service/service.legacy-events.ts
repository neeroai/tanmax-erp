// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const event = z.object({
  id: z.uuid(),
  aggregate_kind: z.enum(["cita", "booking", "request"]),
  aggregate_id: z.uuid(),
  event_type: z.string().min(1),
  from_status: z.string().nullable(),
  to_status: z.string().nullable(),
  occurred_at: z.iso.datetime({ offset: true })
});

/** The caller supplies only UUIDs validated by the company-scoped inventory.
 * Events are diagnostic metadata, not a complete or transactional history. */
export async function observeLegacyVisitEvents(
  legacy: SupabaseClient,
  ids: { appointments: string[]; bookings: string[]; requests?: string[] }
) {
  const items: Array<z.infer<typeof event>> = [];
  const seen = new Set<string>();
  const chunkSize = 100;
  const pageSize = 500;
  const maximum = 50000;
  if (
    ids.appointments.length > 10000 ||
    ids.bookings.length > maximum ||
    (ids.requests?.length ?? 0) > 10000
  )
    return { ok: false as const, reason: "incomplete" as const };
  for (const [kind, values] of [
    ["cita", ids.appointments],
    ["booking", ids.bookings],
    ["request", ids.requests ?? []]
  ] as const) {
    const unique = [...new Set(values.map((id) => id.toLowerCase()))];
    if (
      unique.length !== values.length ||
      unique.some((id) => !z.uuid().safeParse(id).success)
    )
      return { ok: false as const, reason: "incomplete" as const };
    for (let start = 0; start < unique.length; start += chunkSize) {
      const chunk = unique.slice(start, start + chunkSize);
      const allowed = new Set(chunk);
      const remaining = maximum - items.length;
      let expected: number | null = null;
      let examined = 0;
      for (let offset = 0; offset < maximum; offset += pageSize) {
        const page = await legacy
          .from("cita_eventos")
          .select(
            "id,aggregate_kind,aggregate_id,event_type,from_status,to_status,occurred_at",
            { count: "exact" }
          )
          .eq("aggregate_kind", kind)
          .in("aggregate_id", chunk)
          .order("id", { ascending: true })
          .range(offset, offset + pageSize - 1);
        if (page.error || page.count === null || !page.data)
          return { ok: false as const, reason: "unavailable" as const };
        if (expected === null) expected = page.count;
        if (
          expected > remaining ||
          page.count !== expected ||
          page.data.length !== Math.min(pageSize, expected - offset)
        )
          return { ok: false as const, reason: "incomplete" as const };
        for (const value of page.data) {
          const parsed = event.safeParse(value);
          if (
            !parsed.success ||
            parsed.data.aggregate_kind !== kind ||
            !allowed.has(parsed.data.aggregate_id.toLowerCase()) ||
            seen.has(parsed.data.id.toLowerCase())
          )
            return { ok: false as const, reason: "incomplete" as const };
          seen.add(parsed.data.id.toLowerCase());
          items.push(parsed.data);
          examined++;
        }
        if (examined === expected) break;
      }
      if (expected === null || examined !== expected)
        return { ok: false as const, reason: "incomplete" as const };
    }
  }
  return {
    ok: true as const,
    events: items,
    coverageProven: false as const,
    reason: "source_not_fenced" as const
  };
}
