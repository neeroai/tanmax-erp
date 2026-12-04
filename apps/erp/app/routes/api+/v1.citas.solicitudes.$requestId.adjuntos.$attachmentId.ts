// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { LEGACY_VISITS_BRIDGE_ENABLED } from "@carbon/env";
import type { LoaderFunctionArgs } from "react-router";
import { getDatabaseClient } from "~/services/database.server";
import { getLegacyVisitClient } from "~/utils/legacy-visits-client.server";
import { handleLegacyVisitAttachment } from "~/utils/legacy-visits-requests.server";

const unavailable = () =>
  new Response(null, { status: 503, headers: { "Cache-Control": "no-store" } });
export async function loader({ request, params }: LoaderFunctionArgs) {
  if (!LEGACY_VISITS_BRIDGE_ENABLED) return unavailable();
  const legacy = getLegacyVisitClient();
  if (!legacy || !params.requestId || !params.attachmentId)
    return unavailable();
  return handleLegacyVisitAttachment(
    request,
    { requestId: params.requestId, attachmentId: params.attachmentId },
    { legacy, carbon: getCarbonServiceRole(), db: getDatabaseClient() }
  );
}
