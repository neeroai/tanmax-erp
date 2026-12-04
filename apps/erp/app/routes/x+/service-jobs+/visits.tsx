// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { flash } from "@carbon/auth/session.server";
import { RecordOutlet, VStack } from "@carbon/react";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { visitQueue } from "~/modules/service/service.visits";
import VisitsTable from "~/modules/service/ui/Visits/VisitsTable";
import type { Handle } from "~/utils/handle";
import { loadListPage } from "~/utils/list-registry/load.server";
import { serviceVisitsList } from "~/utils/list-registry/service.server";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Visits", context: "visit" }),
  to: path.to.serviceVisits,
  realtime: ["serviceVisit"]
};

export async function loader({ request }: LoaderFunctionArgs) {
  return loadListPage(request, serviceVisitsList, {
    dataKey: "visits",
    onError: {
      redirectTo: path.to.authenticatedRoot,
      message: "Failed to load the visits"
    },
    firstPage: async ({ api, params }) => {
      const [types, crews, counts] = await Promise.all([
        api.service.getServiceVisitTypes({}),
        api.service.getCrews({}),
        api.service.getServiceVisitCounts({})
      ]);
      const failed = types.error ?? crews.error ?? counts.error;
      if (failed) {
        throw redirect(
          path.to.authenticatedRoot,
          await flash(request, error(failed, "Failed to load the visits"))
        );
      }
      return {
        queue: visitQueue(params.get("queue")).key,
        types: types.data ?? [],
        crews: crews.data ?? [],
        counts: counts.data ?? {}
      };
    }
  });
}

export default function ServiceVisitsRoute() {
  const { queue, visits, count, types, crews, counts, infinite } =
    useLoaderData<typeof loader>();

  return (
    <VStack spacing={0} className="h-full">
      <VisitsTable
        data={visits}
        count={count}
        types={types}
        crews={crews}
        queue={queue}
        counts={counts}
        infinite={infinite}
      />
      <RecordOutlet />
    </VStack>
  );
}
