// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  getServiceVisits,
  SERVICE_VISITS_PAGING
} from "~/modules/service/service.service";
import {
  orderLabel,
  visitCustomerSite,
  visitQueue
} from "~/modules/service/service.visits";
import type { ServiceVisit } from "~/modules/service/types";
import { searchList } from "./index.server";

export const serviceVisitsList = searchList({
  key: "service-visits",
  gate: { "service.visits": "View" },
  paging: SERVICE_VISITS_PAGING,
  service: getServiceVisits,
  params: {
    statuses: (params) => [...visitQueue(params.get("queue")).statuses]
  },
  exportValues: {
    visitTypeId: (row: ServiceVisit) => row.type?.name ?? "",
    customerId: visitCustomerSite,
    order: (row: ServiceVisit) =>
      row.salesOrder ? orderLabel(row.salesOrder) : "",
    crewId: (row: ServiceVisit) => row.crew?.name ?? ""
  }
});

export const serviceLists = { [serviceVisitsList.key]: serviceVisitsList };
