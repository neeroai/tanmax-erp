// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { LEGACY_VISITS_BRIDGE_ENABLED } from "@carbon/env";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { systemContext } from "~/modules/service-context.server";
import { getLegacyVisitClient } from "~/utils/legacy-visits-client.server";
import { handleLegacyVisitRequests } from "~/utils/legacy-visits-requests.server";

export const config = { runtime: "nodejs" };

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

async function dispatch(request: Request): Promise<Response> {
  if (!LEGACY_VISITS_BRIDGE_ENABLED) return unavailable();
  const legacy = getLegacyVisitClient();
  if (!legacy) return unavailable();
  const carbon = getCarbonServiceRole();
  return handleLegacyVisitRequests(request, {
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
}

export async function loader({ request }: LoaderFunctionArgs) {
  return dispatch(request);
}
export async function action({ request }: ActionFunctionArgs) {
  return dispatch(request);
}
