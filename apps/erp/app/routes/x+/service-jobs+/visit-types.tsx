// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { RecordOutlet, VStack } from "@carbon/react";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import VisitTypesTable from "~/modules/service/ui/Visits/VisitTypesTable";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Visit types", context: "visit" }),
  to: path.to.serviceVisitTypes
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visitTypes": "View" });
  const types = await api.service.getVisitTypesForSettings({});
  if (types.error) {
    throw redirect(
      path.to.authenticatedRoot,
      await flash(request, error(types.error, "Failed to load the types"))
    );
  }
  return { types: types.data ?? [] };
}

export default function ServiceVisitTypesRoute() {
  const { types } = useLoaderData<typeof loader>();
  return (
    <VStack spacing={0} className="h-full">
      <VisitTypesTable data={types} />
      <RecordOutlet />
    </VStack>
  );
}
