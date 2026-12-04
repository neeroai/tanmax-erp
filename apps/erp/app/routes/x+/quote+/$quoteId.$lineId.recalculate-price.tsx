// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";

// Tanmax: a quote's unit price comes from our engine and the audited edit in
// the partidas table (the partida route), never from this route (COT-V7).
export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  await authorize(request, { "sales.quotes": "Edit" });
  return data(
    { data: null, error: "Prices are edited in the line items table" },
    { status: 403 }
  );
}
