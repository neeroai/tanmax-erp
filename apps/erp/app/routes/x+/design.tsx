// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { msg } from "@lingui/core/macro";
import { DesignViewer } from "~/components/DesignViewer/DesignViewer";
import type { Handle } from "~/utils/handle";
import { moduleMeta } from "~/utils/meta";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

// The live design system: every Carbon component on the Tanmax tokens
// (DESIGN.md "Dónde vive"). Signed-in users only, through the x+ layout.
export const meta = moduleMeta("Design system");

export const handle: Handle = {
  breadcrumb: msg`Design system`,
  to: path.to.designSystem
};

export default function DesignSystemRoute() {
  return <DesignViewer />;
}
