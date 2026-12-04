// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { authorize } from "@carbon/auth/auth.server";
import {
  Heading,
  Table,
  Tbody,
  Td,
  Th,
  Thead,
  Tr,
  VStack
} from "@carbon/react";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { getMissingRequirements } from "~/modules/sales/sales.service";
import { useMissingRequirementLabel } from "~/modules/sales/ui/SalesOrder/useRequirementLabel";
import { useCustomers } from "~/stores";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Order requirements", context: "order" }),
  to: path.to.salesOrderRequirements
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {
    "sales.salesOrders": "View"
  });
  const missing = await getMissingRequirements(client, companyId);
  if (missing.error) {
    throw new Error(
      `Failed to load the missing requirements: ${missing.error.message}`
    );
  }
  return { orders: missing.data ?? [] };
}

/** Open orders with a paper still missing; they are marked on each record. */
export default function OrderRequirementsRoute() {
  const { orders } = useLoaderData<typeof loader>();
  const { t } = useLingui();
  const [customers] = useCustomers();
  const label = useMissingRequirementLabel();

  return (
    <VStack
      spacing={4}
      className="h-full overflow-y-auto p-4 max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]"
    >
      <Heading size="h3">
        {t({ message: "Order requirements", context: "order" })}
      </Heading>
      {orders.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t({
            message: "No open order has missing requirements.",
            context: "order"
          })}
        </p>
      ) : (
        <>
          <ul className="flex w-full flex-col divide-y md:hidden">
            {orders.map((order) => (
              <li key={order.id} className="min-w-0 py-3 text-sm">
                <Link
                  to={path.to.salesOrderDetails(order.id)}
                  className="flex min-h-11 items-center font-bold hover:underline"
                >
                  {order.saeFolio ?? order.salesOrderId}
                </Link>
                <p className="break-words">
                  {customers.find((c) => c.id === order.customerId)?.name ??
                    "—"}
                  {order.proyecto ? ` · ${order.proyecto}` : ""}
                </p>
                <p className="break-words text-muted-foreground">
                  {order.missing.map(label).join(" · ")}
                </p>
              </li>
            ))}
          </ul>
          <Table className="max-md:hidden">
            <Thead>
              <Tr>
                <Th>{t({ message: "Order", context: "order" })}</Th>
                <Th>
                  {t({ message: "Customer · Project", context: "order" })}
                </Th>
                <Th>{t({ message: "Missing papers", context: "order" })}</Th>
              </Tr>
            </Thead>
            <Tbody>
              {orders.map((order) => (
                <Tr key={order.id} className="border-b">
                  <Td>
                    <Link
                      to={path.to.salesOrderDetails(order.id)}
                      className="font-bold hover:underline"
                    >
                      {order.saeFolio ?? order.salesOrderId}
                    </Link>
                    {order.saeFolio ? (
                      <p className="text-xs text-muted-foreground">
                        {order.salesOrderId}
                      </p>
                    ) : null}
                  </Td>
                  <Td>
                    {customers.find((c) => c.id === order.customerId)?.name ??
                      "—"}
                    {order.proyecto ? ` · ${order.proyecto}` : ""}
                  </Td>
                  <Td>{order.missing.map(label).join(" · ")}</Td>
                </Tr>
              ))}
            </Tbody>
          </Table>
        </>
      )}
    </VStack>
  );
}
