// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import {
  LuCalendarCheck,
  LuCalendarRange,
  LuClipboardList,
  LuServer,
  LuWrench
} from "react-icons/lu";
import { usePermissions } from "~/hooks";
import { useSavedViews } from "~/hooks/useSavedViews";
import type { AuthenticatedRouteGroup } from "~/types";
import { visibleGroups } from "~/utils/nav";
import { path } from "~/utils/path";
import { SERVICE_AGENDA_GATE } from "../schedule-access";

export default function useServiceSubmodules() {
  const { t } = useLingui();
  const permissions = usePermissions();
  const { addSavedViewsToRoutes } = useSavedViews();

  const serviceRoutes: AuthenticatedRouteGroup[] = [
    {
      name: t`Manage`,
      routes: [
        {
          name: t({ message: "Visits", context: "visit" }),
          to: path.to.serviceVisits,
          icon: <LuCalendarCheck />
        },
        {
          name: t`Requests`,
          to: path.to.customerVisitRequests,
          icon: <LuClipboardList />
        },
        {
          name: t`Notice review`,
          to: path.to.serviceVisitDeliveryReviews,
          icon: <LuClipboardList />
        },
        {
          name: t({ message: "Jobs", context: "service menu" }),
          to: path.to.serviceJobs,
          icon: <LuWrench />,
          table: "serviceJob"
        },
        {
          name: t({ message: "Schedule", context: "service menu" }),
          to: path.to.serviceSchedule,
          gate: SERVICE_AGENDA_GATE,
          icon: <LuCalendarRange />
        },
        {
          name: t`Customer Assets`,
          to: path.to.customerAssets,
          icon: <LuServer />,
          table: "customerAsset"
        }
      ]
    },
    {
      name: t`Configure`,
      routes: [
        {
          name: t({ message: "Visit types", context: "visit" }),
          to: path.to.serviceVisitTypes,
          icon: <LuClipboardList />
        }
      ]
    }
  ];

  return {
    groups: visibleGroups(serviceRoutes, permissions).map((group) => ({
      ...group,
      routes: group.routes.map(addSavedViewsToRoutes)
    }))
  };
}
