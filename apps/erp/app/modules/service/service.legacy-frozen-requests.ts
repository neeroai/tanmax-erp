// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

const timestamp = z.iso.datetime({ offset: true });
const object = z.record(z.string(), z.unknown());
const window = z
  .strictObject({
    id: z.uuid(),
    starts_at: timestamp,
    ends_at: timestamp,
    timezone: z.string().min(1),
    rank: z.number().int().min(1).max(3),
    created_at: timestamp
  })
  .refine((value) => Date.parse(value.ends_at) > Date.parse(value.starts_at));
const event = z.strictObject({
  id: z.uuid(),
  event_type: z.string().min(1),
  from_status: z.string().nullable(),
  to_status: z.string().nullable(),
  actor_kind: z.string().min(1),
  actor_id: z.string().nullable(),
  source: z.string().min(1),
  reason: z.string().nullable(),
  payload: object,
  correlation_id: z.string().nullable(),
  idempotency_key: z.string().min(1),
  occurred_at: timestamp
});
export const frozenLegacyRequestSchema = z
  .strictObject({
    id: z.uuid(),
    source: z.string().min(1),
    source_ref: z.string().nullable(),
    requester_kind: z.string().min(1),
    requester_id: z.string().nullable(),
    empresa_id: z.uuid(),
    obra_id: z.uuid(),
    contacto_id: z.uuid().nullable(),
    pedido_id: z.uuid().nullable(),
    cotizacion_id: z.uuid().nullable(),
    tipo_code: z.string().min(1),
    description: z.string().min(1),
    context: object,
    status: z.enum([
      "submitted",
      "under_review",
      "accepted",
      "converted",
      "rejected",
      "withdrawn",
      "expired"
    ]),
    cita_id: z.uuid().nullable(),
    reason: z.string().nullable(),
    idempotency_key: z.string().min(1),
    version: z.number().int().nonnegative(),
    submitted_at: timestamp,
    updated_at: timestamp,
    request_kind: z.enum(["initial", "reschedule", "cancellation"]),
    booking_id: z.uuid().nullable(),
    windows: z.array(window).max(3),
    events: z.array(event)
  })
  .refine((value) =>
    value.request_kind === "initial"
      ? value.booking_id === null
      : value.booking_id !== null && value.cita_id !== null
  );
const envelope = z.strictObject({
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  rows: z.array(frozenLegacyRequestSchema).max(100),
  next_after: z.uuid().nullable(),
  source_fenced: z.literal(true)
});
export type FrozenLegacyRequest = z.infer<typeof frozenLegacyRequestSchema>;

/** Process each validated page from the fenced source. The callback must stage
 * idempotently: it may have received earlier pages if a later page is refused.
 * Completion of this scan does not certify identities, evidence or cutover. */
export async function scanFrozenLegacyRequests(
  legacy: SupabaseClient,
  targetCompanyId: string,
  legacyCompanyId: string,
  stagePage: (rows: FrozenLegacyRequest[]) => Promise<void>
) {
  if (!targetCompanyId.trim() || !z.uuid().safeParse(legacyCompanyId).success)
    return { ok: false as const, reason: "validation" as const };
  const company = legacyCompanyId.toLowerCase();
  const windowIds = new Set<string>(),
    eventIds = new Set<string>();
  let after: string | null = null,
    expected: number | null = null,
    seen = 0,
    pageSize = 100;
  try {
    for (;;) {
      const response = await legacy
        .rpc("citas_frozen_request_page", {
          p_target_company_id: targetCompanyId,
          p_legacy_company_id: company,
          p_after: after,
          p_limit: pageSize
        })
        .abortSignal(AbortSignal.timeout(15_000));
      // The source bounds each JSON response. A smaller page can preserve a
      // large history without truncating it; a single oversized row refuses.
      if (response.error?.code === "54000" && pageSize > 1) {
        pageSize >>= 1;
        continue;
      }
      if (response.error)
        return { ok: false as const, reason: "unavailable" as const };
      const parsed = envelope.safeParse(response.data);
      if (!parsed.success)
        return { ok: false as const, reason: "incomplete" as const };
      const page = parsed.data;
      if (expected === null) expected = page.total;
      if (
        page.total !== expected ||
        page.rows.length !== Math.min(pageSize, expected - seen)
      )
        return { ok: false as const, reason: "incomplete" as const };
      let previous: string | null = after;
      for (const item of page.rows) {
        const id = item.id.toLowerCase();
        if (
          item.empresa_id.toLowerCase() !== company ||
          (previous !== null && id <= previous) ||
          new Set(item.windows.map((value) => value.rank)).size !==
            item.windows.length
        )
          return { ok: false as const, reason: "incomplete" as const };
        previous = id;
        for (const entry of item.windows) {
          const key = entry.id.toLowerCase();
          if (windowIds.has(key))
            return { ok: false as const, reason: "incomplete" as const };
          windowIds.add(key);
        }
        for (const entry of item.events) {
          const key = entry.id.toLowerCase();
          if (eventIds.has(key))
            return { ok: false as const, reason: "incomplete" as const };
          eventIds.add(key);
        }
      }
      seen += page.rows.length;
      if (
        (seen < expected &&
          (!previous || page.next_after?.toLowerCase() !== previous)) ||
        (seen === expected && page.next_after !== null)
      )
        return { ok: false as const, reason: "incomplete" as const };
      if (page.rows.length) await stagePage(page.rows);
      if (seen === expected)
        return {
          ok: true as const,
          count: seen,
          coverageProven: false as const
        };
      after = previous;
    }
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}
