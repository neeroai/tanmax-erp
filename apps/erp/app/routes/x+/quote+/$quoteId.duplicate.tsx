// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { revisionRefusal } from "~/modules/sales/quotes.tanmax.revisiones";
import {
  copyQuote,
  getQuoteRevisionState
} from "~/modules/sales/sales.service";
import { getDatabaseClient } from "~/services/database.server";

export async function action({ request, params }: ActionFunctionArgs) {
  assertIsPost(request);
  const { companyId, userId } = await authorize(request, {
    "sales.quotes": "Create"
  });

  const { quoteId: id } = params;
  if (!id) throw new Error("Could not find id");

  const formData = await request.formData();
  const asRevision = formData.get("asRevision") === "true";
  const quoteId = String(formData.get("quoteId"));

  if (!quoteId)
    return {
      success: false,
      message: "Invalid form data"
    };

  const serviceRole = await getCarbonServiceRole();

  // A revision replaces a sent quote: refuse a replaced one, or one with an order.
  if (asRevision) {
    const state = await getQuoteRevisionState(serviceRole, companyId, quoteId);
    if (state.error) {
      return data(
        { success: false as const, message: "Failed to load quote" },
        { status: 400 }
      );
    }
    const refusal = revisionRefusal("revise", state.data);
    if (refusal) {
      return data(
        { success: false as const, message: refusal },
        { status: 400 }
      );
    }
  }

  const copy = await copyQuote(serviceRole, getDatabaseClient(), {
    sourceId: quoteId,
    targetId: asRevision ? quoteId : "",
    companyId: companyId,
    userId: userId
  });

  if (copy.error) {
    return {
      success: false,
      message: "Failed to duplicate quote"
    };
  }

  return {
    success: true,
    data: {
      newQuoteId: copy.data?.newQuoteId
    }
  };
}
