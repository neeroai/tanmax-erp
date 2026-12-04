// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { RecordOutlet, brandName } from "@carbon/react";
import type { MetaFunction } from "react-router";
import type { Handle } from "~/utils/handle";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export const meta: MetaFunction = () => {
  return [{ title: `${brandName()} | Visit` }];
};

// No breadcrumb here: the visit emits the list's link through detailBreadcrumb.
export const handle: Handle = {};

export default function ServiceVisitLayoutRoute() {
  return <RecordOutlet />;
}
