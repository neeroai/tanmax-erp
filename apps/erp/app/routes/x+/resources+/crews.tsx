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
import CrewsTable from "~/modules/resources/ui/Crews/CrewsTable";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Crews", context: "visit" }),
  to: path.to.crews
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "resources.crews": "View" });
  const roster = await api.service.getCrewRoster({});
  if (roster.error) {
    throw redirect(
      path.to.authenticatedRoot,
      await flash(request, error(roster.error, "Failed to load the crews"))
    );
  }
  return { crews: roster.data.crews, members: roster.data.members };
}

export default function CrewsRoute() {
  const { crews, members } = useLoaderData<typeof loader>();
  return (
    <VStack spacing={0} className="h-full">
      <CrewsTable data={crews} members={members} />
      <RecordOutlet />
    </VStack>
  );
}
