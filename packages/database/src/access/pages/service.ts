// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Page } from "../registry";

export const LABEL = "Service";

export const PAGES = [
  {
    id: "service.jobs",
    label: "Jobs",
    maxLevel: "Full",
    tables: [
      "serviceJob",
      "serviceJobEstimateLine",
      "serviceJobItem",
      "serviceJobTime"
    ],
    // The service job list is the module's root.
    paths: ["/x/service-jobs", "/x/service-job/"]
  },
  {
    // The dispatch grid assigns technicians to jobs.
    id: "service.schedule",
    label: "Schedule",
    maxLevel: "Full",
    tables: ["serviceJobAssignment"],
    paths: ["/x/service-jobs/schedule"]
  },
  {
    id: "service.visits",
    label: "Visits",
    maxLevel: "Full",
    tables: ["serviceVisit", "serviceVisitEvent", "serviceVisitPiece"],
    paths: [
      "/x/service-jobs/visits",
      "/x/service-jobs/visit-requests",
      "/x/service-jobs/visit-notices",
      "/x/service-visit/",
      "/x/service-visit-request/"
    ]
  },
  {
    // What the company sells as a visit.
    id: "service.visitTypes",
    label: "Visit Types",
    maxLevel: "Full",
    tables: ["serviceVisitType"],
    paths: ["/x/service-jobs/visit-types"]
  },
  {
    id: "service.customerAssets",
    label: "Customer Assets",
    maxLevel: "Full",
    tables: ["customerAsset"],
    paths: [
      "/x/service-jobs/assets",
      "/x/customer-asset/",
      "/x/customer/$customerId/assets"
    ]
  }
] as const satisfies readonly Page[];
