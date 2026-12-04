// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import {
  aiAccuracyValidator,
  inboxReportsGate
} from "~/modules/inbox/inbox.models";
import AiAccuracy from "~/modules/inbox/ui/Reports/AiAccuracy";
import ReportsTabs from "~/modules/inbox/ui/Reports/ReportsTabs";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export const handle: Handle = {
  breadcrumb: msg`AI accuracy`,
  to: path.to.inboxAiAccuracy
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, inboxReportsGate("View"));
  const days = Number(new URL(request.url).searchParams.get("days"));
  const input = aiAccuracyValidator.safeParse({ days });
  const report = await api.inbox.getInboxAiAccuracy(
    input.success ? input.data : {}
  );
  if (report.error) {
    throw new Response("The AI accuracy could not be read.", { status: 500 });
  }
  return { report: report.data };
}

export default function InboxAiAccuracyRoute() {
  const { report } = useLoaderData<typeof loader>();
  return (
    <div className="mx-auto w-full max-w-5xl space-y-4 p-4">
      <ReportsTabs />
      <AiAccuracy report={report} />
    </div>
  );
}
