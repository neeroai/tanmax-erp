// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const request = z.object({
  id: z.uuid(),
  empresa_id: z.uuid(),
  status: z.enum([
    "submitted",
    "under_review",
    "accepted",
    "converted",
    "rejected",
    "withdrawn",
    "expired"
  ]),
  request_kind: z.enum(["initial", "reschedule", "cancellation"]),
  booking_id: z.uuid().nullable(),
  cita_id: z.uuid().nullable(),
  version: z.number().int().nonnegative(),
  submitted_at: z.iso.datetime({ offset: true }),
  windows: z
    .array(
      z.object({
        id: z.uuid(),
        preferred_slot: z.string().min(1),
        timezone: z.string().min(1),
        rank: z.number().int().min(1).max(3)
      })
    )
    .max(3),
  windowCount: z
    .array(z.object({ count: z.number().int().nonnegative() }))
    .length(1)
});

/** Internal diagnostics only. Counted pages cannot certify an unfenced source. */
export async function observeLegacyRequests(
  legacy: SupabaseClient,
  legacyCompanyId: string
) {
  const pageSize = 500;
  const maximum = 10000;
  const ids = new Set<string>();
  const windowIds = new Set<string>();
  const rows: Array<z.infer<typeof request>> = [];
  let expected: number | null = null;
  for (let offset = 0; offset < maximum; offset += pageSize) {
    const page = await legacy
      .from("cita_solicitudes")
      .select(
        "id,empresa_id,status,request_kind,booking_id,cita_id,version,submitted_at,windows:cita_solicitud_ventanas(id,preferred_slot,timezone,rank),windowCount:cita_solicitud_ventanas(count)",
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
      const parsed = request.safeParse(value);
      if (!parsed.success)
        return { ok: false as const, reason: "incomplete" as const };
      const item = parsed.data;
      if (
        item.empresa_id.toLowerCase() !== legacyCompanyId.toLowerCase() ||
        ids.has(item.id.toLowerCase()) ||
        item.windowCount[0]?.count !== item.windows.length ||
        new Set(item.windows.map((window) => window.rank)).size !==
          item.windows.length
      )
        return { ok: false as const, reason: "incomplete" as const };
      ids.add(item.id.toLowerCase());
      for (const window of item.windows) {
        if (windowIds.has(window.id.toLowerCase()))
          return { ok: false as const, reason: "incomplete" as const };
        windowIds.add(window.id.toLowerCase());
      }
      item.windows.sort((a, b) => a.rank - b.rank);
      rows.push(item);
    }
    if (rows.length === expected) break;
  }
  if (expected === null || rows.length !== expected)
    return { ok: false as const, reason: "incomplete" as const };
  return {
    ok: true as const,
    requests: rows.map(({ windowCount: _count, ...item }) => item),
    windowCount: windowIds.size,
    coverageProven: false as const,
    reason: "source_not_fenced" as const
  };
}
