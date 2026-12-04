// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { Database } from "@carbon/database";
import { LEGACY_VISITS_BRIDGE_ENABLED } from "@carbon/env";
import type { SupabaseClient } from "@supabase/supabase-js";
import { systemContext } from "~/modules/service-context.server";
import { submitLegacyCustomerVisitChange } from "~/modules/service/service.server";
import {
  readBoundedVisitBody,
  resolveLegacyVisitCustomer
} from "~/modules/service/service.service";
import { legacyCustomerVisitChangeValidator } from "~/modules/service/service.visits";
import { getLegacyVisitClient } from "~/utils/legacy-visits-client.server";

const unavailable = () =>
  Response.json(
    {
      error: {
        code: "unavailable",
        message: "Servicio temporalmente no disponible."
      }
    },
    { status: 503, headers: { "Cache-Control": "no-store" } }
  );

type LegacyActor = Extract<
  Awaited<ReturnType<typeof resolveLegacyVisitCustomer>>,
  { ok: true }
>;
type Dependencies = {
  legacy: SupabaseClient;
  carbon: SupabaseClient<Database>;
  context: (actor: LegacyActor) => Promise<ServiceContext | null>;
};

/** Authenticate at the legacy source and recheck the Carbon identity. */
export async function handleLegacyVisitChangeRequest(
  request: Request,
  bookingId: string | undefined,
  kind: "reschedule" | "cancellation",
  dependencies: Dependencies
) {
  if (request.method !== "POST")
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7).trim()
    : "";
  if (!token)
    return new Response("Unauthorized", {
      status: 401,
      headers: { "Cache-Control": "no-store" }
    });
  try {
    const actor = await resolveLegacyVisitCustomer(
      dependencies.legacy,
      dependencies.carbon,
      token
    );
    if (!actor.ok) {
      if (actor.reason === "unavailable") return unavailable();
      return new Response(
        actor.reason === "unauthorized" ? "Unauthorized" : "Forbidden",
        {
          status: actor.reason === "unauthorized" ? 401 : 403,
          headers: { "Cache-Control": "no-store" }
        }
      );
    }
    const { body, tooLarge } = await readBoundedVisitBody(request);
    if (tooLarge)
      return Response.json(
        {
          error: {
            code: "payload_too_large",
            message: "Datos demasiado grandes."
          }
        },
        { status: 413 }
      );
    const allowed =
      kind === "reschedule"
        ? ["reason", "preferredWindows", "idempotencyKey"]
        : ["reason", "idempotencyKey"];
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).some((key) => !allowed.includes(key))
    )
      return Response.json(
        { error: { code: "invalid_input", message: "Datos inválidos." } },
        { status: 400 }
      );
    const parsed = legacyCustomerVisitChangeValidator.safeParse({
      ...body,
      bookingId,
      kind
    });
    if (!parsed.success)
      return Response.json(
        { error: { code: "invalid_input", message: "Datos inválidos." } },
        { status: 400 }
      );
    const ctx = await dependencies.context(actor);
    if (!ctx) return unavailable();
    const result = await submitLegacyCustomerVisitChange(ctx, {
      actor,
      request: parsed.data
    });
    if (result.error) {
      const status =
        result.error.category === "conflict"
          ? 409
          : result.error.category === "forbidden"
            ? 403
            : result.error.category === "validation"
              ? 400
              : 503;
      if (status === 503) return unavailable();
      return Response.json(
        {
          error: {
            code:
              status === 409
                ? "idempotency_conflict"
                : status === 403
                  ? "forbidden"
                  : "invalid_input"
          }
        },
        { status, headers: { "Cache-Control": "no-store" } }
      );
    }
    return Response.json(
      { data: { id: result.data.id } },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return unavailable();
  }
}

/** Existing endpoints stay gated until history, identity and cutover are reconciled. */
export async function submitChangeRequest(
  request: Request,
  bookingId: string | undefined,
  kind: "reschedule" | "cancellation"
) {
  if (!LEGACY_VISITS_BRIDGE_ENABLED) return unavailable();
  try {
    const legacy = getLegacyVisitClient();
    if (!legacy) return unavailable();
    const carbon = getCarbonServiceRole();
    return await handleLegacyVisitChangeRequest(request, bookingId, kind, {
      legacy,
      carbon,
      context: async (actor) => {
        const company = await carbon
          .from("company")
          .select("companyGroupId")
          .eq("id", actor.companyId)
          .maybeSingle();
        if (company.error || !company.data?.companyGroupId) return null;
        return systemContext({
          companyId: actor.companyId,
          companyGroupId: company.data.companyGroupId,
          onBehalfOf: actor.userId
        });
      }
    });
  } catch {
    return unavailable();
  }
}
