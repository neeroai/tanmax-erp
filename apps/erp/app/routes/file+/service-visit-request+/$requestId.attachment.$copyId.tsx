// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { LoaderFunctionArgs } from "react-router";
import { readOfficeVisitRequestAttachment } from "~/modules/service/service.service";

const notFound = () => new Response(null, { status: 404 });
/** No raw Storage path or provider URL crosses the HTTP boundary. */
export async function loader({ request, params }: LoaderFunctionArgs) {
  const auth = await authorize(request, { "service.visits": "Edit" });
  if (auth.caller !== "session" || auth.role !== "employee")
    return new Response(null, { status: 403 });
  const { requestId, copyId } = params;
  if (!requestId || !copyId) return notFound();
  const file = await readOfficeVisitRequestAttachment(
    getCarbonServiceRole(),
    auth.companyId,
    requestId,
    copyId
  );
  if (!file) return notFound();
  return new Response(file.bytes as BodyInit, {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.bytes.byteLength),
      "Content-Disposition": `${file.preview ? "inline" : "attachment"}; filename="visit-attachment-${copyId.replace(/[^A-Za-z0-9_-]/g, "")}"`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
      "Content-Security-Policy": "default-src 'none'; sandbox"
    }
  });
}
