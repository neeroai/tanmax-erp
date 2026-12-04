// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { assertIsPost } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { fetchAllFromTable } from "@carbon/database";
import { validationError, validator } from "@carbon/form";
import { getLogger } from "@carbon/logger";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { data, useLoaderData } from "react-router";
import { z } from "zod";
import { zfd } from "zod-form-data";
import { NewRecordPage } from "~/components/NewRecordPage";
import { useUrlParams } from "~/hooks";
import {
  directOrderValidator,
  orderFromForm
} from "~/modules/sales/orders.tanmax.alta";
import { PRECIO_MINIMO_COTIZABLE } from "~/modules/sales/quotes.tanmax.campos";
import { getQuotableItemIds } from "~/modules/sales/sales.service";
import DirectOrderForm from "~/modules/sales/ui/SalesOrder/DirectOrderForm";
import type { Handle } from "~/utils/handle";
import { newRecordMeta } from "~/utils/meta";
import { path } from "~/utils/path";

const logger = getLogger("erp", "sales-order-new");

export const meta = newRecordMeta("Sales Order");

export const handle: Handle = {
  breadcrumb: msg`Orders`,
  to: path.to.salesOrders
};

/** The products the picker offers (list price above the minimum) and their catalogue prices. */
export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.salesOrders": "Create"
  });
  const [ids, prices] = await Promise.all([
    getQuotableItemIds(client, companyId, PRECIO_MINIMO_COTIZABLE),
    fetchAllFromTable<{ itemId: string; unitSalePrice: number | null }>(
      client,
      "itemUnitSalePrice",
      "itemId, unitSalePrice",
      (query) =>
        query
          .eq("companyId", companyId)
          .gt("unitSalePrice", PRECIO_MINIMO_COTIZABLE)
          .order("itemId")
    )
  ]);
  if (ids.error || prices.error) {
    logger.error("Failed to load the catalogue", {
      error: ids.error ?? prices.error
    });
    return data(
      { quotableItemIds: [] as string[], prices: {} as Record<string, number> },
      { status: 500 }
    );
  }
  const priceByItem: Record<string, number> = {};
  for (const row of prices.data ?? []) {
    if (row.unitSalePrice !== null) priceByItem[row.itemId] = row.unitSalePrice;
  }
  return { quotableItemIds: ids.data, prices: priceByItem };
}

const itemsValidator = zfd.json(
  z.array(
    z.object({ itemId: z.string().min(1), quantity: z.number().positive() })
  )
);

export async function action({ request }: ActionFunctionArgs) {
  assertIsPost(request);
  const { api } = await authorize(request, { "sales.salesOrders": "Create" });

  const formData = await request.formData();
  const validation = await validator(directOrderValidator).validate(formData);
  if (validation.error) return validationError(validation.error);

  const items = itemsValidator.safeParse(formData.get("items") ?? "[]");
  if (!items.success || items.data.length === 0) {
    return data({ missing: true }, { status: 400 });
  }

  const result = await api.sales.createDirectSalesOrder({
    customerId: validation.data.customerId,
    order: orderFromForm(validation.data),
    items: items.data
  });
  if (result.error || !result.data) {
    // A refusal is read in the person's language by the form.
    return data({ orderRefusal: result.error?.message ?? "" }, { status: 400 });
  }
  throw redirect(path.to.salesOrder(result.data.salesOrderId));
}

export default function SalesOrderNewRoute() {
  const [params] = useUrlParams();
  const { quotableItemIds, prices } = useLoaderData<typeof loader>();

  return (
    <NewRecordPage>
      <DirectOrderForm
        customerId={params.get("customerId") ?? ""}
        quotableItemIds={quotableItemIds}
        prices={prices}
      />
    </NewRecordPage>
  );
}
