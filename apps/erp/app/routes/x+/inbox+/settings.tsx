// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { RecordOutlet } from "@carbon/react";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import SettingsTabs from "~/modules/inbox/ui/Settings/SettingsTabs";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export async function loader({ request }: LoaderFunctionArgs) {
  await authorize(request, { "inbox.settings": "View" });
  return null;
}

export const handle: Handle = {
  breadcrumb: msg`Settings`,
  to: path.to.inboxSettings
};

export default function InboxSettingsLayout() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 p-4">
      <SettingsTabs />
      <RecordOutlet />
    </div>
  );
}
