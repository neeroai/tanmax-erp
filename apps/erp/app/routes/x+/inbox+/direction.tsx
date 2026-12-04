// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { redirect } from "@carbon/utils";
import type { LoaderFunctionArgs } from "react-router";
import { path } from "~/utils/path";

/** Direction is a view of the inbox list: this route only gates it and sends the person there. */
export async function loader({ request }: LoaderFunctionArgs) {
  await authorize(request, { "inbox.direction": "View" });
  return redirect(`${path.to.inbox}?view=direction`);
}
