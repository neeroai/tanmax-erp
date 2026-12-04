// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type {
  getCrews,
  getCustomerAsset,
  getCustomerAssets,
  getSalesReturnLinesByAsset,
  getServiceBacklog,
  getServiceJob,
  getServiceJobAssignmentsRange,
  getServiceJobEstimateLines,
  getServiceJobItems,
  getServiceJobTime,
  getServiceJobs,
  getServiceJobsByAsset,
  getServiceVisit,
  getServiceVisitEvents,
  getServiceVisitPieces,
  getServiceVisitTypes,
  getServiceVisits,
  getVisitOrderLines
} from "./service.service";

export type CustomerAsset = NonNullable<
  Awaited<ReturnType<typeof getCustomerAssets>>["data"]
>[number];

export type CustomerAssetDetail = NonNullable<
  Awaited<ReturnType<typeof getCustomerAsset>>["data"]
>;

export type CustomerAssetServiceJob = NonNullable<
  Awaited<ReturnType<typeof getServiceJobsByAsset>>["data"]
>[number];

export type CustomerAssetReturnLine = NonNullable<
  Awaited<ReturnType<typeof getSalesReturnLinesByAsset>>["data"]
>[number];

export type ServiceJob = NonNullable<
  Awaited<ReturnType<typeof getServiceJobs>>["data"]
>[number];

export type ServiceJobDetail = NonNullable<
  Awaited<ReturnType<typeof getServiceJob>>["data"]
>;

export type ServiceJobTime = NonNullable<
  Awaited<ReturnType<typeof getServiceJobTime>>["data"]
>[number];

export type ServiceJobItem = NonNullable<
  Awaited<ReturnType<typeof getServiceJobItems>>["data"]
>[number];

export type ServiceJobEstimateLine = NonNullable<
  Awaited<ReturnType<typeof getServiceJobEstimateLines>>["data"]
>[number];

export type ServiceJobAssignment = NonNullable<
  Awaited<ReturnType<typeof getServiceJobAssignmentsRange>>["data"]
>[number];

export type ServiceBacklogJob = NonNullable<
  Awaited<ReturnType<typeof getServiceBacklog>>["data"]
>[number];

export type ServiceVisit = NonNullable<
  Awaited<ReturnType<typeof getServiceVisits>>["data"]
>[number];

export type ServiceVisitDetail = NonNullable<
  Awaited<ReturnType<typeof getServiceVisit>>["data"]
>;

export type ServiceVisitPiece = NonNullable<
  Awaited<ReturnType<typeof getServiceVisitPieces>>["data"]
>[number];

export type ServiceVisitEvent = NonNullable<
  Awaited<ReturnType<typeof getServiceVisitEvents>>["data"]
>[number];

export type ServiceVisitType = NonNullable<
  Awaited<ReturnType<typeof getServiceVisitTypes>>["data"]
>[number];

export type Crew = NonNullable<
  Awaited<ReturnType<typeof getCrews>>["data"]
>[number];

export type VisitOrderLine = NonNullable<
  Awaited<ReturnType<typeof getVisitOrderLines>>["data"]
>[number];
