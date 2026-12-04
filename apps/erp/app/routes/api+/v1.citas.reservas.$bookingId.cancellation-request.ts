// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { ActionFunctionArgs } from "react-router";
import { submitChangeRequest } from "~/utils/legacy-visits-http.server";

export const config = { runtime: "nodejs" };
export async function action({ request, params }: ActionFunctionArgs) {
  return submitChangeRequest(request, params.bookingId, "cancellation");
}
