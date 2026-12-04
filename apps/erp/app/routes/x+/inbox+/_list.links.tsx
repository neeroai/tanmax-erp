// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import type { LoaderFunctionArgs } from "react-router";
import { z } from "zod";

const query = z.object({
  documentType: z.enum(["quote", "salesOrder"]),
  q: z.string().max(60).default(""),
  customerId: z.string().min(1).max(60).optional()
});

/** Quotes or sales orders of this company by readable id, for the ticket panel's link search. */
export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.conversations": "Edit" });
  const url = new URL(request.url);
  const parsed = query.safeParse({
    documentType: url.searchParams.get("documentType"),
    q: url.searchParams.get("q") ?? "",
    customerId: url.searchParams.get("customerId") ?? undefined
  });
  if (!parsed.success) {
    throw new Response("Unknown document type", { status: 400 });
  }
  return api.inbox.searchInboxLinkDocuments({
    documentType: parsed.data.documentType,
    term: parsed.data.q,
    customerId: parsed.data.customerId
  });
}
