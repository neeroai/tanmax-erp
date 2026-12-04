// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The two legacy-visit HTTP handlers, apart from their routes: React Router
// strips only loader/action/middleware/headers from the client bundle, so an
// exported handler in a route took its server-only imports to the browser.

import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { Database } from "@carbon/database";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { submitLegacyCustomerVisitRequest } from "~/modules/service/service.server";
import {
  readBoundedVisitBody,
  readLegacyCustomerVisitAttachment,
  resolveLegacyVisitCustomer
} from "~/modules/service/service.service";
import { legacyExternalCustomerVisitRequestValidator } from "~/modules/service/service.visits";

const unavailableEmpty = () =>
  new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });

type LegacyActor = Extract<
  Awaited<ReturnType<typeof resolveLegacyVisitCustomer>>,
  { ok: true }
>;
type Dependencies = {
  legacy: SupabaseClient;
  carbon: SupabaseClient<Database>;
  context: (actor: LegacyActor) => Promise<ServiceContext | null>;
};

const unavailableJson = () =>
  Response.json(
    {
      error: {
        code: "unavailable",
        message: "Servicio temporalmente no disponible."
      }
    },
    { status: 503, headers: { "Cache-Control": "no-store" } }
  );

/** The customer bearer token is checked at the configured legacy source on every call. */
export async function handleLegacyVisitRequests(
  request: Request,
  dependencies: Dependencies
): Promise<Response> {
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
      if (actor.reason === "unavailable") return unavailableJson();
      return new Response(
        actor.reason === "unauthorized" ? "Unauthorized" : "Forbidden",
        {
          status: actor.reason === "unauthorized" ? 401 : 403,
          headers: { "Cache-Control": "no-store" }
        }
      );
    }

    // A draft in Carbon has no legacy obra UUID. Do not fabricate one or
    // expose an incomplete response until all legacy readers are reconciled.
    if (request.method === "GET") return unavailableJson();
    if (request.method !== "POST")
      return new Response(null, {
        status: 405,
        headers: { Allow: "GET, POST" }
      });

    const { body, tooLarge } = await readBoundedVisitBody(request);
    if (tooLarge)
      return Response.json(
        {
          error: {
            code: "payload_too_large",
            message: "Datos demasiado grandes."
          }
        },
        { status: 413, headers: { "Cache-Control": "no-store" } }
      );
    const input =
      body && typeof body === "object" && !Array.isArray(body)
        ? {
            ...body,
            idempotencyKey:
              "idempotencyKey" in body
                ? body.idempotencyKey
                : crypto.randomUUID()
          }
        : body;
    const parsed = legacyExternalCustomerVisitRequestValidator.safeParse(input);
    if (!parsed.success)
      return Response.json(
        {
          error: {
            code: "invalid_input",
            message: "Datos inválidos.",
            details: parsed.error.flatten()
          }
        },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    if (parsed.data.companyId !== actor.legacyCompanyId) {
      return new Response("Forbidden", {
        status: 403,
        headers: { "Cache-Control": "no-store" }
      });
    }
    const context = await dependencies.context(actor);
    if (!context) return unavailableJson();
    const result = await submitLegacyCustomerVisitRequest(context, {
      actor,
      request: parsed.data
    });
    if (result.error) {
      if (
        result.error.category === "rule" &&
        result.error.message === "CITA_ANTES_DEL_MINIMO"
      ) {
        return Response.json(
          {
            error: {
              code: "antes_del_minimo",
              message:
                "El primer día que se puede pedir es el tercer día hábil."
            }
          },
          { status: 422, headers: { "Cache-Control": "no-store" } }
        );
      }
      if (result.error.category === "conflict")
        return Response.json(
          {
            error: {
              code: "idempotency_conflict",
              message: "La clave de idempotencia ya se usó con otros datos."
            }
          },
          { status: 409, headers: { "Cache-Control": "no-store" } }
        );
      if (result.error.category === "forbidden")
        return new Response("Forbidden", {
          status: 403,
          headers: { "Cache-Control": "no-store" }
        });
      if (result.error.category === "validation")
        return Response.json(
          {
            error: {
              code: "invalid_input",
              message: "Datos inválidos."
            }
          },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      return unavailableJson();
    }
    return Response.json(
      { data: result.data },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    // Neither tokens nor provider errors are returned to the caller.
    return unavailableJson();
  }
}

export async function handleLegacyVisitAttachment(
  request: Request,
  ids: { requestId: string; attachmentId: string },
  deps: {
    legacy: SupabaseClient;
    carbon: SupabaseClient;
    db: Kysely<KyselyDatabase>;
  }
) {
  const header = request.headers.get("authorization");
  const token = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token)
    return new Response(null, {
      status: 401,
      headers: { "Cache-Control": "no-store" }
    });
  try {
    const actor = await resolveLegacyVisitCustomer(
      deps.legacy,
      deps.carbon,
      token
    );
    if (!actor.ok)
      return actor.reason === "unavailable"
        ? unavailableEmpty()
        : new Response(null, {
            status: actor.reason === "unauthorized" ? 401 : 403
          });
    const file = await readLegacyCustomerVisitAttachment(
      deps.db,
      deps.carbon,
      actor,
      ids
    );
    if (!file)
      return new Response(null, {
        status: 404,
        headers: { "Cache-Control": "no-store" }
      });
    return new Response(file.bytes as BodyInit, {
      headers: {
        "Content-Type": file.mime,
        "Content-Length": String(file.bytes.byteLength),
        "Content-Disposition": `${file.preview ? "inline" : "attachment"}; filename="visit-attachment"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox"
      }
    });
  } catch {
    return unavailableEmpty();
  }
}
