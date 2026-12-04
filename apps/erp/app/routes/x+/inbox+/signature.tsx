// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { msg } from "@lingui/core/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { signatureForm } from "~/modules/inbox/inbox.models";
import SettingsTabs from "~/modules/inbox/ui/Settings/SettingsTabs";
import SignatureSettings from "~/modules/inbox/ui/Settings/SignatureSettings";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export { RouteErrorBoundary as ErrorBoundary } from "@carbon/react/ErrorBoundary";

export const handle: Handle = {
  breadcrumb: msg`My signature`,
  to: path.to.inboxSignature
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, {
    "inbox.conversations": "View"
  });
  const signature = await api.inbox.getInboxSignature({});
  if (signature.error)
    throw new Response("The signature could not be read.", { status: 500 });
  return { signature: signature.data?.signature ?? "" };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(signatureForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request);
  const result = await api.inbox.upsertInboxSignature({
    signature: input.data.signature ?? ""
  });
  return respond(args.request, result).redirect(path.to.inboxSignature, {
    message: "Signature saved"
  });
}

export default function SignatureRoute() {
  const { signature } = useLoaderData<typeof loader>();
  return (
    <div className="mx-auto w-full max-w-4xl space-y-4 p-4">
      <SettingsTabs />
      <SignatureSettings signature={signature} />
    </div>
  );
}
