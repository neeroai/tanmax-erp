// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { VStack } from "@carbon/react";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { SaeWorkList } from "~/modules/sales/ui/SaeWorkList/SaeWorkList";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Send to SAE", context: "menu" }),
  to: path.to.saeWorkList
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "sales.salesOrders": "View" });
  const list = await api.sales.getSaeWorkList({});
  if (list.error) {
    throw new Error(`Failed to load the SAE work list: ${list.error.message}`);
  }
  return { rows: list.data ?? [] };
}

export default function SaeWorkListRoute() {
  const { rows } = useLoaderData<typeof loader>();
  return (
    <VStack spacing={0} className="h-full">
      <SaeWorkList rows={rows} />
    </VStack>
  );
}
