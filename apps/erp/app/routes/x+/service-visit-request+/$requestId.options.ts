// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";

/** A separate loader keeps both option lists paged without a privileged picker. */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  if (!params.requestId) throw new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const after = url.searchParams.get("after");
  if (url.searchParams.get("list") === "locations") {
    const result = await api.service.getCustomerVisitRequestLocations({
      requestId: params.requestId,
      after
    });
    if (result.error)
      return {
        locations: [],
        nextCursor: null,
        listError: result.error.message
      };
    return {
      locations: result.data.locations,
      nextCursor: result.data.nextCursor
    };
  }
  if (url.searchParams.get("list") === "resources") {
    const result = await api.service.getCustomerVisitRequestOptions({ after });
    if (result.error)
      return {
        resources: [],
        nextCursor: null,
        listError: result.error.message
      };
    return {
      resources: result.data.resources,
      nextCursor: result.data.nextCursor
    };
  }
  throw new Response("Invalid list", { status: 400 });
}
