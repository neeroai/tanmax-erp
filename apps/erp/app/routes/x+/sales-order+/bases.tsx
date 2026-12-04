// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import { fetchAllFromTable } from "@carbon/database";
import { getLogger } from "@carbon/logger";
import type { LoaderFunctionArgs } from "react-router";
import { data } from "react-router";

const logger = getLogger("erp", "sales-order-bases");

/** The customer's base orders a production order may be drawn from: not cancelled. */
export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.salesOrders": "View"
  });
  const customerId = new URL(request.url).searchParams.get("customerId");
  if (!customerId) return { bases: [] };

  const orders = await fetchAllFromTable<{
    id: string;
    salesOrderId: string;
    customFields: { proyecto?: string } | null;
  }>(client, "salesOrder", "id, salesOrderId, customFields", (query) =>
    query
      .eq("companyId", companyId)
      .eq("customerId", customerId)
      .eq("customFields->>tipo", "base")
      .neq("status", "Cancelled")
      .order("id")
  );
  if (orders.error) {
    logger.error("Failed to load base orders", { error: orders.error });
    return data({ bases: [] }, { status: 500 });
  }
  return {
    bases: (orders.data ?? []).map((order) => ({
      id: order.id,
      salesOrderId: order.salesOrderId,
      proyecto: order.customFields?.proyecto ?? null
    }))
  };
}
