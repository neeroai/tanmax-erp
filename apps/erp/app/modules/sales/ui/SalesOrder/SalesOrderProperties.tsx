// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Json } from "@carbon/database";
import {
  DatePicker,
  InlineLabelsProvider,
  InputControlled,
  ValidatedForm
} from "@carbon/form";
import { toastServiceError, useAction } from "@carbon/query";
import {
  Button,
  Copy,
  HStack,
  IconButton,
  Subheading,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  VStack
} from "@carbon/react";
import { DEFAULT_CURRENCY_DECIMALS, formatMoney } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { ReactNode } from "react";
import { useCallback } from "react";
import { LuCopy, LuKeySquare, LuLink, LuRefreshCcw } from "react-icons/lu";
import { useFetcher, useParams } from "react-router";
import { z } from "zod";
import { zfd } from "zod-form-data";
import {
  Assignee,
  EmployeeAvatar,
  ExchangeRateUpdatedAt,
  useOptimisticAssignment
} from "~/components";
import {
  Currency,
  Customer,
  CustomerContact,
  Employee,
  Location
} from "~/components/Form";
import CustomFormInlineFields from "~/components/Form/CustomFormInlineFields";
import { usePermissions, useRouteData, useUser } from "~/hooks";
import type { action } from "~/routes/x+/items+/update";
import type { action as exchangeRateAction } from "~/routes/x+/sales-order+/$orderId.exchange-rate";
import { path } from "~/utils/path";
import { copyToClipboard } from "~/utils/string";
import { orderMoney } from "../../orders.tanmax.edicion";
import { isSalesOrderLocked } from "../../sales.models";
import type { SalesOrder, SalesOrderLine } from "../../types";
import { useOrderRecord } from "./useOrderRecord";

// Tanmax v1: Carbon fields Tanmax does not use (assignee, customer PO, engineering contact, requested date, location, currency).
const hideForTanmax = true;

const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

/** An empty editable field keeps its label and reads «—»; the field's own «Add …» button is the edit affordance. */
const EmptyAwareField = ({
  label,
  empty,
  children
}: {
  label: string;
  empty: boolean;
  children: ReactNode;
}) =>
  empty ? (
    <VStack spacing={1} className="w-full">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <InlineLabelsProvider value={false}>{children}</InlineLabelsProvider>
    </VStack>
  ) : (
    <>{children}</>
  );

const SalesOrderProperties = () => {
  const { t } = useLingui();
  const { orderId } = useParams();
  if (!orderId) throw new Error("orderId not found");

  const routeData = useRouteData<{
    salesOrder: SalesOrder;
    lines: SalesOrderLine[];
    invoiceSummary: { invoicedAmount: number; paidAmount: number };
  }>(path.to.salesOrder(orderId));

  // Dinero: the same priced lines the partidas table adds up, plus IVA 16%.
  const totals = orderMoney(routeData?.lines ?? []);
  const facturado = routeData?.invoiceSummary?.invoicedAmount ?? 0;
  const cobrado = routeData?.invoiceSummary?.paidAmount ?? 0;
  const { validatedDownPayment, status } = useOrderRecord();
  // A cancelled order owes nothing: no balance to read.
  const cancelled = status === "Cancelled";

  const fetcher = useAction<typeof action>({
    onError: (data) => {
      toastServiceError(data);
    }
  });
  const { company } = useUser();
  const exchangeRateFetcher = useFetcher<typeof exchangeRateAction>();

  const onUpdate = useCallback(
    (
      field: keyof SalesOrder | "receiptRequestedDate" | "receiptPromisedDate",
      value: string | null
    ) => {
      if (value === routeData?.salesOrder[field]) {
        return;
      }
      const formData = new FormData();

      formData.append("ids", orderId);
      formData.append("field", field);
      formData.append("value", value ?? "");
      fetcher.submit(formData, {
        method: "post",
        action: path.to.bulkUpdateSalesOrder
      });
    },

    // oxlint-disable-next-line react/exhaustive-deps -- suppressed due to migration
    [orderId, routeData?.salesOrder]
  );

  const onUpdateCustomFields = useCallback(
    (value: string) => {
      const formData = new FormData();

      formData.append("ids", orderId);
      formData.append("table", "salesOrder");
      formData.append("value", value);

      fetcher.submit(formData, {
        method: "post",
        action: path.to.customFields
      });
    },

    // oxlint-disable-next-line react/exhaustive-deps -- suppressed due to migration
    [orderId]
  );

  const permissions = usePermissions();
  const optimisticAssignment = useOptimisticAssignment({
    id: orderId,
    table: "salesOrder"
  });
  const assignee =
    optimisticAssignment !== undefined
      ? optimisticAssignment
      : routeData?.salesOrder?.assignee;

  const canUpdate = permissions.has({ "sales.salesOrders": "Edit" });
  const isLocked = isSalesOrderLocked(routeData?.salesOrder?.status);
  const isDisabled = !canUpdate || isLocked;

  return (
    <VStack
      spacing={4}
      className="w-96 bg-background/30 h-full overflow-y-auto scrollbar-thin scrollbar-track-transparent scrollbar-thumb-accent border-l border-border px-4 py-2 text-sm"
    >
      <VStack spacing={4}>
        <HStack className="w-full justify-between">
          <Subheading as="h3" variant="light">
            {t({ message: "Order details", context: "order" })}
          </Subheading>
          <HStack spacing={1}>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  aria-label={t`Link`}
                  size="sm"
                  className="p-1"
                  onClick={() =>
                    copyToClipboard(
                      window.location.origin +
                        path.to.salesOrderDetails(orderId)
                    )
                  }
                >
                  <LuLink className="w-3 h-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <span>Copy link to Sales Order</span>
              </TooltipContent>
            </Tooltip>
            <Copy
              text={orderId}
              label={t`Copy sales order unique identifier`}
              icon={<LuKeySquare className="size-3" />}
              variant="ghost"
              className="w-auto"
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  aria-label={t`Copy`}
                  size="sm"
                  className="p-1"
                  onClick={() =>
                    copyToClipboard(routeData?.salesOrder?.salesOrderId ?? "")
                  }
                >
                  <LuCopy className="w-3 h-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                <span>Copy Sales Order number</span>
              </TooltipContent>
            </Tooltip>
          </HStack>
        </HStack>
        <span className="text-sm">{routeData?.salesOrder?.salesOrderId}</span>
      </VStack>

      <VStack spacing={2} className="w-full rounded-md border bg-card p-3">
        <Subheading as="h3" variant="light">
          {t({ message: "Money", context: "order" })}
        </Subheading>
        <dl className="grid w-full grid-cols-[1fr_auto] gap-x-4 gap-y-1">
          <dt className="text-muted-foreground">
            {t({ message: "Total", context: "order" })}
          </dt>
          <dd className="text-right font-bold">
            {usd(totals.total)}
            {totals.unpriced > 0 ? (
              <span className="block text-xs font-medium text-amber-700">
                {t({ message: "Incomplete", context: "order" })}
              </span>
            ) : null}
          </dd>
          <dt className="text-muted-foreground">
            {t({ message: "Down payment", context: "order" })}
          </dt>
          <dd className="text-right">
            {validatedDownPayment === null ? "—" : usd(validatedDownPayment)}
          </dd>
          <dt className="text-muted-foreground">
            {t({ message: "Invoiced", context: "order" })}
          </dt>
          <dd className="text-right">{facturado > 0 ? usd(facturado) : "—"}</dd>
          <dt className="text-muted-foreground">
            {t({ message: "Balance", context: "order" })}
          </dt>
          <dd className="text-right font-bold">
            {cancelled ? "—" : usd(totals.total - cobrado)}
            {totals.unpriced > 0 && !cancelled ? (
              <span className="block text-xs font-medium text-amber-700">
                {t({ message: "Incomplete", context: "order" })}
              </span>
            ) : null}
          </dd>
        </dl>
      </VStack>

      <Subheading as="h3" variant="light">
        {t({ message: "General", context: "order" })}
      </Subheading>

      {!hideForTanmax && (
        <Assignee
          id={orderId}
          table="salesOrder"
          value={assignee ?? ""}
          variant="inline"
          isReadOnly={!canUpdate}
        />
      )}

      <ValidatedForm
        defaultValues={{ customerId: routeData?.salesOrder?.customerId }}
        validator={z.object({
          customerId: z.string().min(1, { message: "Customer is required" })
        })}
        className="w-full"
      >
        <Customer
          name="customerId"
          inline
          isReadOnly={isDisabled}
          onChange={(value) => {
            if (value?.value) {
              onUpdate("customerId", value.value);
            }
          }}
        />
      </ValidatedForm>

      {!hideForTanmax && (
        <ValidatedForm
          defaultValues={{
            customerReference:
              routeData?.salesOrder?.customerReference ?? undefined
          }}
          validator={z.object({
            customerReference: zfd.text(z.string().optional())
          })}
          className="w-full"
        >
          <InputControlled
            name="customerReference"
            label={t`Customer PO`}
            value={routeData?.salesOrder?.customerReference ?? ""}
            size="sm"
            inline
            onBlur={(e) => {
              onUpdate("customerReference", e.target.value);
            }}
          />
        </ValidatedForm>
      )}

      <ValidatedForm
        defaultValues={{
          customerContactId: routeData?.salesOrder?.customerContactId ?? ""
        }}
        validator={z.object({
          customerContactId: zfd.text(z.string().optional())
        })}
        className="w-full"
      >
        <EmptyAwareField
          label={t({ message: "Requester", context: "order" })}
          empty={!routeData?.salesOrder?.customerContactId && !isDisabled}
        >
          <CustomerContact
            name="customerContactId"
            label={t({ message: "Requester", context: "order" })}
            customer={routeData?.salesOrder?.customerId ?? ""}
            inline
            inlinePlaceholder="—"
            isReadOnly={isDisabled}
            onChange={(customerContact) => {
              if (customerContact?.id) {
                onUpdate("customerContactId", customerContact.id);
              }
            }}
          />
        </EmptyAwareField>
      </ValidatedForm>

      {!hideForTanmax && (
        <ValidatedForm
          defaultValues={{
            customerEngineeringContactId:
              routeData?.salesOrder?.customerEngineeringContactId ?? ""
          }}
          validator={z.object({
            customerEngineeringContactId: zfd.text(z.string().optional())
          })}
          className="w-full"
        >
          <CustomerContact
            name="customerEngineeringContactId"
            label={t`Engineering Contact`}
            customer={routeData?.salesOrder?.customerId ?? ""}
            inline
            isReadOnly={isDisabled}
            onChange={(customerEngineeringContact) => {
              if (customerEngineeringContact?.id) {
                onUpdate(
                  "customerEngineeringContactId",
                  customerEngineeringContact.id
                );
              }
            }}
          />
        </ValidatedForm>
      )}

      <ValidatedForm
        defaultValues={{
          orderDate: routeData?.salesOrder?.orderDate ?? ""
        }}
        validator={z.object({
          orderDate: z.string().min(1, { message: "Order date is required" })
        })}
        className="w-full"
      >
        <DatePicker
          name="orderDate"
          label={t({ message: "Date", context: "order" })}
          inline
          onChange={(date) => {
            onUpdate("orderDate", date);
          }}
        />
      </ValidatedForm>

      {!hideForTanmax && (
        <ValidatedForm
          defaultValues={{
            receiptRequestedDate:
              routeData?.salesOrder?.receiptRequestedDate ?? ""
          }}
          validator={z.object({
            receiptRequestedDate: z.string()
          })}
          className="w-full"
        >
          <DatePicker
            name="receiptRequestedDate"
            label={t`Requested Date`}
            inline
            onChange={(date) => {
              onUpdate("receiptRequestedDate", date);
            }}
          />
        </ValidatedForm>
      )}

      <ValidatedForm
        defaultValues={{
          receiptPromisedDate: routeData?.salesOrder?.receiptPromisedDate ?? ""
        }}
        validator={z.object({
          receiptPromisedDate: z.string()
        })}
        className="w-full"
      >
        <DatePicker
          name="receiptPromisedDate"
          label={t({ message: "Scheduled", context: "order" })}
          inline
          isDisabled={
            !canUpdate ||
            ["Cancelled", "Invoiced"].includes(
              routeData?.salesOrder?.status ?? ""
            )
          }
          onChange={(date) => {
            onUpdate("receiptPromisedDate", date);
          }}
        />
      </ValidatedForm>

      {!hideForTanmax && (
        <ValidatedForm
          defaultValues={{ locationId: routeData?.salesOrder?.locationId }}
          validator={z.object({
            locationId: z.string().min(1, { message: "Location is required" })
          })}
          className="w-full"
        >
          <Location
            label={t`Sales Order Location`}
            name="locationId"
            inline
            isReadOnly={isDisabled}
            onChange={(value) => {
              if (value?.value) {
                onUpdate("locationId", value.value);
              }
            }}
          />
        </ValidatedForm>
      )}

      <ValidatedForm
        defaultValues={{
          salesPersonId: routeData?.salesOrder?.salesPersonId ?? undefined
        }}
        validator={zfd.text(z.string().optional())}
        className="w-full"
      >
        <EmptyAwareField
          label={t({ message: "Responsible", context: "order" })}
          empty={!routeData?.salesOrder?.salesPersonId && !isDisabled}
        >
          <Employee
            name="salesPersonId"
            label={t({ message: "Responsible", context: "order" })}
            inline
            inlinePlaceholder="—"
            isReadOnly={isDisabled}
            onChange={(value) => {
              if (value?.value) {
                onUpdate("salesPersonId", value.value);
              }
            }}
          />
        </EmptyAwareField>
      </ValidatedForm>

      {!hideForTanmax && (
        <>
          <ValidatedForm
            defaultValues={{
              currencyCode: routeData?.salesOrder?.currencyCode ?? undefined
            }}
            validator={z.object({
              currencyCode: zfd.text(z.string().optional())
            })}
            className="w-full"
          >
            <Currency
              name="currencyCode"
              label={t`Currency`}
              inline
              value={routeData?.salesOrder?.currencyCode ?? ""}
              isReadOnly={isDisabled}
              onChange={(value) => {
                if (value?.value) {
                  onUpdate("currencyCode", value.value);
                }
              }}
            />
          </ValidatedForm>

          {routeData?.salesOrder?.currencyCode &&
            routeData?.salesOrder?.currencyCode !==
              company.baseCurrencyCode && (
              <VStack spacing={2}>
                <HStack spacing={1}>
                  <span className="text-xs text-muted-foreground">
                    Exchange Rate
                  </span>
                  {routeData?.salesOrder?.exchangeRateUpdatedAt && (
                    <ExchangeRateUpdatedAt
                      value={routeData?.salesOrder?.exchangeRateUpdatedAt}
                    />
                  )}
                </HStack>
                <HStack className="w-full justify-between">
                  <span>{routeData?.salesOrder?.exchangeRate}</span>
                  <IconButton
                    size="sm"
                    variant="secondary"
                    aria-label={t`Refresh`}
                    icon={<LuRefreshCcw />}
                    isDisabled={isDisabled}
                    onClick={() => {
                      exchangeRateFetcher.submit(null, {
                        method: "post",
                        action: path.to.salesOrderExchangeRate(orderId)
                      });
                    }}
                  />
                </HStack>
              </VStack>
            )}
        </>
      )}
      <VStack spacing={2}>
        <span className="text-xs font-medium text-muted-foreground">
          {t({ message: "Created by", context: "order" })}
        </span>
        {/* @ts-expect-error TS2322 */}
        <EmployeeAvatar employeeId={routeData?.salesOrder?.createdBy} />
      </VStack>

      <CustomFormInlineFields
        customFields={
          (routeData?.salesOrder?.customFields ?? {}) as Record<string, Json>
        }
        table="salesOrder"
        tags={[]}
        onUpdate={onUpdateCustomFields}
      />
    </VStack>
  );
};

export default SalesOrderProperties;
