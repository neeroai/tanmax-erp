// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  if (!params.visitId) throw new Response("Not found", { status: 404 });
  const visit = await api.service.getServiceVisit({
    serviceVisitId: params.visitId
  });
  if (visit.error || !visit.data.legacyBooking)
    throw new Response("Not found", { status: 404 });
  const after = new URL(request.url).searchParams.get("after");
  const result = await api.service.getCustomerVisitRequestOptions({ after });
  if (result.error)
    return { resources: [], nextCursor: null, listError: result.error.message };
  return {
    resources: result.data.resources,
    nextCursor: result.data.nextCursor
  };
}
