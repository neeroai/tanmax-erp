// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { holdsGate } from "@carbon/database/access";
import { validator } from "@carbon/form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  useViewport
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatMoney,
  formatPercent,
  formatQuantity,
  redirect
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { FileObject } from "@supabase/storage-js";
import type { JSONContent } from "@tiptap/react";
import { useMemo } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData, useParams } from "react-router";
import { DeferredFiles } from "~/components";
import { useRouteData } from "~/hooks";
import { orderPartidaImporte } from "~/modules/sales/orders.tanmax";
import {
  effectiveDiscount,
  orderLineMoney,
  orderMoney
} from "~/modules/sales/orders.tanmax.edicion";
import { salesOrderValidator } from "~/modules/sales/sales.models";
import type {
  Opportunity,
  SalesOrder,
  SalesOrderLine
} from "~/modules/sales/types";
import {
  OpportunityDocuments,
  OpportunityNotes
} from "~/modules/sales/ui/Opportunity";
import { OrderAuthorizations } from "~/modules/sales/ui/SalesOrder/OrderAuthorizations";
import { OrderDecisionPanel } from "~/modules/sales/ui/SalesOrder/OrderDecisionPanel";
import { OrderDownPayments } from "~/modules/sales/ui/SalesOrder/OrderDownPayments";
import {
  OrderEditHistory,
  OrderTimeline
} from "~/modules/sales/ui/SalesOrder/OrderHistory";
import {
  OrderEditNotice,
  OrderLinesEditor
} from "~/modules/sales/ui/SalesOrder/OrderLinesEditor";
import { OrderRequirements } from "~/modules/sales/ui/SalesOrder/OrderRequirements";
import { useOrderRecord } from "~/modules/sales/ui/SalesOrder/useOrderRecord";
import { OrderVisits } from "~/modules/service/ui/Visits/OrderVisits";
import { SaeOrderMapping } from "~/modules/service/ui/Visits/SaeOrderMapping";
import { setCustomFields } from "~/utils/form";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api, companyId, permissions } = await authorize(request, {
    "sales.salesOrders": "View"
  });

  const { orderId } = params;
  if (!orderId) throw new Error("Could not find orderId");

  // Tanmax v1: shipping and payment terms are not shown, so they are not read.
  const order = await api.sales.getSalesOrder({ salesOrderId: orderId });

  if (order.error) {
    throw redirect(
      path.to.salesOrders,
      await flash(request, error(order.error, "Failed to load order"))
    );
  }

  // Tanmax v1: "Solicitante" is the customer contact, the same value the panel edits.
  let solicitante: string | null = null;
  let visitContactId: string | null = null;
  if (order.data?.customerContactId) {
    const contact = await api.sales.getCustomerContact({
      customerContactId: order.data.customerContactId
    });
    if (contact.error) throw new Error(contact.error.message);
    solicitante =
      [contact.data?.contact?.firstName, contact.data?.contact?.lastName]
        .filter(Boolean)
        .join(" ") || null;
    if (contact.data?.customerId === order.data.customerId)
      visitContactId = contact.data?.id ?? null;
  }

  // Somebody who does not see the visits sees «—», not 0.
  const visits = holdsGate(permissions, { "service.visits": "View" }, companyId)
    ? await api.service.getServiceVisits({ salesOrderId: orderId })
    : null;
  if (visits?.error) throw new Error(visits.error.message);

  const saeMapping = holdsGate(
    permissions,
    { "settings.integrations": "Edit" },
    companyId
  )
    ? await api.service.getSaeOrderMapping({ orderId })
    : null;
  if (saeMapping?.error) throw new Error(saeMapping.error.message);

  return {
    saeMapping: saeMapping?.data ?? null,
    visits: visits ? visits.data.rows : null,
    visitCustomerId: order.data?.customerId ?? null,
    visitContactId,
    solicitante,
    internalNotes: (order.data?.internalNotes ?? {}) as JSONContent,
    externalNotes: (order.data?.externalNotes ?? {}) as JSONContent
  };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(salesOrderValidator).request(args, {
    params: ["orderId"]
  });
  if ("invalid" in input) return input.invalid;
  const { orderId } = input.params;

  const { api } = await authorize(args.request);
  const result = await api.sales.updateSalesOrderDetails({
    ...input.data,
    id: orderId,
    customFields: input.formData ? setCustomFields(input.formData) : undefined
  });
  return respond(args.request, result).redirect(path.to.salesOrder(orderId), {
    message: "Updated order"
  });
}

const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

/** «Persiana Ventex · Recámaras · 1.60 × 1.80 m × 4 pzas» → name and the rest. */
const splitDescription = (description: string): [string, string] => {
  const at = description.indexOf(" · ");
  return at === -1
    ? [description, ""]
    : [description.slice(0, at), description.slice(at + 3)];
};

export default function SalesOrderDetailsRoute() {
  const { t } = useLingui();
  const {
    solicitante,
    internalNotes,
    externalNotes,
    visits,
    visitCustomerId,
    visitContactId,
    saeMapping
  } = useLoaderData<typeof loader>();
  const { orderId } = useParams();
  if (!orderId) throw new Error("Could not find orderId");
  // PED-D11: on a phone the record is read only; only the decision panel signs.
  const { isPhone } = useViewport();
  const { editable, validatedDownPayment } = useOrderRecord();

  const orderData = useRouteData<{
    salesOrder: SalesOrder;
    lines: SalesOrderLine[];
    opportunity: Opportunity;
    customer: { name: string | null; taxId?: string | null } | null;
    quote: { customFields?: unknown } | null;
    files: Promise<FileObject[]>;
  }>(path.to.salesOrder(orderId));

  if (!orderData) throw new Error("Could not find order data");

  // Read-only partidas; a line without a price keeps precio null and shows «—».
  const rows = useMemo(
    () =>
      orderData.lines
        .filter((line) => line.salesOrderLineType !== "Comment")
        .map((line) => {
          const money = orderLineMoney({
            unitPrice: line.unitPrice,
            customFields: line.customFields
          });
          return {
            id: line.id!,
            itemId: line.itemId ?? null,
            clave: line.itemReadableId ?? "",
            descripcion: line.description ?? "",
            unidad: line.unitOfMeasureCode ?? "EA",
            cantidad: line.saleQuantity ?? 0,
            precio: money.list,
            desc: effectiveDiscount(money),
            importe: orderPartidaImporte({
              cantidad: line.saleQuantity ?? 0,
              precio: money.net,
              desc: 0
            })
          };
        }),
    [orderData.lines]
  );
  const totals = useMemo(() => orderMoney(orderData.lines), [orderData.lines]);
  const order = orderData.salesOrder;
  const custom = (order.customFields ?? {}) as Record<string, unknown>;
  const proyecto =
    (typeof custom.proyecto === "string" && custom.proyecto) ||
    ((orderData.quote?.customFields ?? {}) as Record<string, unknown>).proyecto;
  const folio =
    typeof custom.saeFolio === "string" && custom.saeFolio
      ? custom.saeFolio
      : order.salesOrderId;
  const shortDate = (value: string | null | undefined) =>
    value
      ? new Intl.DateTimeFormat("es-MX", {
          dateStyle: "medium",
          timeZone: "UTC"
        }).format(new Date(value))
      : "—";
  // Below 360 px «Incompleto» goes on its own line under the amount.
  const incompletoChip = (alignRight = false) => (
    <span
      className={`ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800 max-[359px]:mt-1 max-[359px]:block max-[359px]:w-fit ${alignRight ? "max-[359px]:ml-auto" : "max-[359px]:ml-0"}`}
    >
      {t({ message: "Incomplete", context: "order" })}
    </span>
  );
  const money = (value: number | null) => (value === null ? "—" : usd(value));
  const unitLabel = (row: (typeof rows)[number]) =>
    row.unidad === "m2"
      ? "m²"
      : row.cantidad === 1
        ? t({ message: "pc", context: "order" })
        : t({ message: "pcs", context: "order" });

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <OrderDecisionPanel />
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex flex-col gap-3">
          <div>
            <div className="text-xs font-semibold tracking-widest text-muted-foreground">
              {t({ message: "ORDER", context: "order" })}
            </div>
            <h1 className="text-3xl font-bold">
              {(typeof proyecto === "string" && proyecto) ||
                t({ message: "Without project", context: "order" })}
            </h1>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
            <dt className="text-muted-foreground max-sm:hidden">
              {t({ message: "Customer", context: "order" })}
            </dt>
            <dd className="max-sm:hidden">{orderData.customer?.name ?? ""}</dd>
            <dt className="text-muted-foreground">
              {t({ message: "Tax ID", context: "order" })}
            </dt>
            <dd>{orderData.customer?.taxId || "—"}</dd>
            <dt className="text-muted-foreground">
              {t({ message: "Requester", context: "order" })}
            </dt>
            <dd>{solicitante ?? "—"}</dd>
          </dl>
        </div>
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-right text-sm">
          <dt className="text-muted-foreground">
            {t({ message: "Folio", context: "order" })}
          </dt>
          <dd className="font-medium">{folio}</dd>
          <dt className="text-muted-foreground">
            {t({ message: "Date", context: "order" })}
          </dt>
          <dd className="font-medium">{shortDate(order.orderDate)}</dd>
          <dt className="text-muted-foreground">
            {t({ message: "Scheduled", context: "order" })}
          </dt>
          <dd className="font-medium">
            {shortDate(order.receiptPromisedDate)}
          </dd>
          <dt className="text-muted-foreground">
            {t({ message: "Currency", context: "order" })}
          </dt>
          <dd className="font-medium">USD</dd>
        </dl>
      </div>

      <div className="grid grid-cols-2 gap-4 rounded-md border bg-card p-4 sm:grid-cols-4">
        <div>
          <div className="text-xs text-muted-foreground">
            {t({ message: "Total", context: "order" })}
          </div>
          <div className="text-lg font-bold">
            {usd(totals.total)}
            {totals.unpriced > 0 ? incompletoChip() : null}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">
            {t({ message: "Line items", context: "order" })}
          </div>
          <div className="text-lg font-bold">{rows.length}</div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">
            {t({ message: "Appointments", context: "order" })}
          </div>
          <div className="text-lg font-bold">
            {visits ? visits.length : "—"}
          </div>
        </div>
        <div>
          <div className="text-xs text-muted-foreground">
            {t({ message: "Down payment", context: "order" })}
          </div>
          <div className="text-lg font-bold">
            {validatedDownPayment === null ? "—" : usd(validatedDownPayment)}
          </div>
        </div>
      </div>

      <OrderAuthorizations />
      <OrderDownPayments />
      <OrderRequirements />
      {saeMapping?.enabled ? (
        <SaeOrderMapping orderId={orderId} folio={saeMapping.folio} />
      ) : null}
      {visits ? (
        <OrderVisits
          visits={visits}
          order={{
            id: orderId,
            customerId: order.customerId ?? null,
            customerContactId:
              visitCustomerId === order.customerId &&
              visitContactId === order.customerContactId
                ? visitContactId
                : null,
            status: order.status ?? null
          }}
        />
      ) : null}

      {editable && !isPhone ? (
        <OrderLinesEditor rows={rows} />
      ) : (
        <Card>
          <CardHeader className="border-b bg-transparent">
            <CardTitle>
              {t({ message: "Line items", context: "order" })}
            </CardTitle>
            <CardDescription>
              {rows.length === 1
                ? t({ message: "1 line item", context: "order" })
                : t({
                    message: `${rows.length} line items`,
                    context: "order"
                  })}
              {totals.unpriced > 0
                ? ` · ${t({
                    message: `${totals.unpriced} without price`,
                    context: "order"
                  })}`
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {!editable ? (
              <div className="pt-4">
                <OrderEditNotice />
              </div>
            ) : null}
            <div className="flex flex-col gap-3 pt-4 sm:hidden">
              {rows.map((row) => (
                <div key={row.id} className="rounded-md border p-3">
                  <div className="text-sm">
                    {splitDescription(row.descripcion)[0]}
                  </div>
                  {splitDescription(row.descripcion)[1] ? (
                    <div className="text-xs text-muted-foreground">
                      {splitDescription(row.descripcion)[1]}
                    </div>
                  ) : null}
                  <div className="font-mono text-xs text-muted-foreground">
                    {row.clave}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                    <div>
                      <div className="text-xs text-muted-foreground">
                        {t({ message: "Quantity", context: "order" })}
                      </div>
                      {formatQuantity(row.cantidad, "en-US")} {unitLabel(row)}
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">
                        {t({ message: "Unit price", context: "order" })}
                      </div>
                      {money(row.precio)}
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground">
                        {t({ message: "Discount %", context: "order" })}
                      </div>
                      {row.desc}%
                    </div>
                    <div className="text-right">
                      <div className="text-xs text-muted-foreground">
                        {t({ message: "Amount", context: "order" })}
                      </div>
                      <span className="font-bold">{money(row.importe)}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-2 font-medium">#</th>
                    <th className="py-2 pr-2 font-medium">
                      {t({ message: "Quantity", context: "order" })}
                    </th>
                    <th className="w-44 py-2 pr-4 font-medium">
                      {t({ message: "Key", context: "order" })}
                    </th>
                    <th className="w-full py-2 pr-2 font-medium">
                      {t({ message: "Product", context: "order" })}
                    </th>
                    <th className="py-2 pr-2 font-medium">
                      {t({ message: "Motor", context: "order" })}
                    </th>
                    <th className="py-2 pr-2 text-right font-medium">
                      {t({ message: "Unit price", context: "order" })}
                    </th>
                    <th className="py-2 pr-2 text-right font-medium">
                      {t({ message: "Discount %", context: "order" })}
                    </th>
                    <th className="py-2 text-right font-medium">
                      {t({ message: "Amount", context: "order" })}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={row.id} className="border-b last:border-0">
                      <td className="py-2 pr-2 text-muted-foreground">
                        {index + 1}
                      </td>
                      <td className="whitespace-nowrap py-2 pr-2">
                        {formatQuantity(row.cantidad, "en-US")} {unitLabel(row)}
                      </td>
                      <td className="w-44 whitespace-nowrap py-2 pr-4 font-mono text-xs">
                        {row.clave}
                      </td>
                      <td className="w-full max-w-0 py-2 pr-2">
                        <div className="flex min-w-[160px] flex-col">
                          <span className="truncate" title={row.descripcion}>
                            {splitDescription(row.descripcion)[0]}
                          </span>
                          {splitDescription(row.descripcion)[1] ? (
                            <span className="truncate text-xs text-muted-foreground">
                              {splitDescription(row.descripcion)[1]}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        {row.unidad === "m2" ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-xs">
                            {t({ message: "Manual", context: "order" })}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 pr-2 text-right">
                        {money(row.precio)}
                      </td>
                      <td className="py-2 pr-2 text-right">{row.desc}%</td>
                      <td className="py-2 text-right font-bold">
                        {money(row.importe)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <OrderEditHistory />
      <OrderTimeline />

      <OpportunityNotes
        key={`notes-${orderId}`}
        id={orderData.salesOrder.id}
        table="salesOrder"
        title={t({ message: "Internal log", context: "order" })}
        internalDescription={t({ message: "Internal notes", context: "order" })}
        internalNotes={internalNotes}
        externalNotes={externalNotes}
      />
      <DeferredFiles key={`documents-${orderId}`} resolve={orderData.files}>
        {(resolvedFiles) => (
          <OpportunityDocuments
            opportunity={orderData.opportunity}
            attachments={resolvedFiles}
            id={orderId}
            type="Sales Order"
          />
        )}
      </DeferredFiles>

      <div className="z-10 mt-auto flex flex-col gap-2 rounded-md border bg-card px-4 py-3 shadow-md md:sticky md:bottom-0 md:flex-row md:flex-wrap md:items-center md:justify-end md:gap-8">
        <div className="grid grid-cols-3 gap-x-3 text-xs md:contents md:text-sm">
          <div>
            <div className="text-muted-foreground">
              {t({ message: "Subtotal", context: "order" })}
            </div>
            <div className="font-medium">{usd(totals.subtotal)}</div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "Discount %", context: "order" })}
            </div>
            <div className="font-medium">
              {formatPercent(totals.descuento / 100, "en-US")}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground">
              {t({ message: "VAT 16%", context: "order" })}
            </div>
            <div className="font-medium">{usd(totals.iva)}</div>
          </div>
        </div>
        <div className="flex items-baseline justify-between gap-x-2 whitespace-nowrap max-[359px]:flex-wrap md:block">
          <span className="text-sm text-muted-foreground">
            {t({ message: "Total USD", context: "order" })}{" "}
          </span>
          <span className="text-2xl font-bold">{usd(totals.total)}</span>
          {totals.unpriced > 0 ? incompletoChip(true) : null}
        </div>
      </div>
    </div>
  );
}
