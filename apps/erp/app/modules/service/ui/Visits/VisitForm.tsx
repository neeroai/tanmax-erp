// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useUpdateControlledField, ValidatedForm } from "@carbon/form";
import { useLoaderQuery } from "@carbon/query";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useId, useRef, useState } from "react";
import type { z } from "zod";
import {
  Boolean,
  Combobox,
  Customer,
  CustomerContact,
  CustomerLocation,
  DatePicker,
  Select,
  Submit,
  TextArea
} from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import {
  orderLabel,
  serviceVisitValidator,
  visitSlots
} from "../../service.visits";
import type { Crew, ServiceVisitType } from "../../types";
import { useVisitAction } from "./useVisitAction";
import { useVisitSlotLabels, useVisitTypeName } from "./VisitStatus";

type VisitOrder = {
  id: string;
  salesOrderId: string | null;
  customFields: unknown;
};

type VisitFormProps = {
  initialValues: Partial<z.input<typeof serviceVisitValidator>>;
  types: ServiceVisitType[];
  crews: Crew[];
  /** The company asks for an authorization before a visit is scheduled. */
  needsAuthorization: boolean;
};

/** Schedules a visit: what, where, when and who goes. */
export default function VisitForm({
  initialValues,
  types,
  crews,
  needsAuthorization
}: VisitFormProps) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const slots = useVisitSlotLabels();
  const typeName = useVisitTypeName();
  const { fetcher, refusal } = useVisitAction();
  const [customerId, setCustomerId] = useState(
    initialValues.customerId || undefined
  );
  const currentCustomer = useRef(customerId);
  const formId = useId();
  const setField = useUpdateControlledField(formId);
  const [typeId, setTypeId] = useState(initialValues.visitTypeId || undefined);
  const selectedType = types.find((type) => type.id === typeId);
  const wholeDay = selectedType?.wholeDay ?? false;
  const orders = useLoaderQuery<{ data: VisitOrder[] | null; error: unknown }>(
    customerId ? path.to.api.visitOrders(customerId) : null
  );
  const ordersLoading =
    !!customerId &&
    (orders.isPending || (orders.isFetching && !orders.data?.data));
  const ordersFailed = !!customerId && (orders.isError || !!orders.data?.error);

  return (
    <Card>
      <ValidatedForm
        id={formId}
        validator={serviceVisitValidator}
        method="post"
        action={path.to.serviceVisitNew}
        defaultValues={{ billable: false, slot: "Morning", ...initialValues }}
        fetcher={fetcher}
      >
        <CardHeader>
          <CardTitle>
            {t({ message: "Schedule visit", context: "visit" })}
          </CardTitle>
          <CardDescription>
            {needsAuthorization
              ? t({
                  message:
                    "The half day is held now. The crew is told once the visit is authorized.",
                  context: "visit"
                })
              : t({
                  message: "The visit is scheduled as soon as you save.",
                  context: "visit"
                })}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid w-full grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2">
            <Select
              name="visitTypeId"
              label={t({ message: "Type", context: "visit" })}
              options={types
                .filter((type) => type.active)
                .map((type) => ({ value: type.id, label: typeName(type) }))}
              onChange={(option) => setTypeId(option?.value)}
            />
            <Customer
              name="customerId"
              label={t({ message: "Customer", context: "visit" })}
              onChange={(option) => {
                const next = option?.value;
                if (next === currentCustomer.current) return;
                currentCustomer.current = next;
                setField("customerLocationId", "");
                setField("customerContactId", "");
                setField("salesOrderId", "");
                setCustomerId(next);
              }}
            />
            <CustomerLocation
              name="customerLocationId"
              label={t({ message: "Site", context: "visit" })}
              customer={customerId}
            />
            <CustomerContact
              name="customerContactId"
              label={t({ message: "Contact", context: "visit" })}
              customer={customerId}
              isOptional
            />
            <div>
              <Combobox
                name="salesOrderId"
                label={t({ message: "Order", context: "visit" })}
                isReadOnly={!customerId || ordersLoading || ordersFailed}
                isLoading={ordersLoading}
                placeholder={
                  customerId
                    ? undefined
                    : t({
                        message: "Choose a customer first",
                        context: "visit"
                      })
                }
                options={(orders.data?.data ?? []).map((order) => ({
                  value: order.id,
                  label: orderLabel(order)
                }))}
                isOptional={selectedType?.kind !== "Installation"}
              />
              {ordersFailed ? (
                <div role="alert" className="mt-1 text-sm text-destructive">
                  {t`Failed to load sales orders`}{" "}
                  <Button
                    type="button"
                    variant="link"
                    isDisabled={orders.isFetching}
                    onClick={() => void orders.refetch()}
                  >
                    {t`Retry`}
                  </Button>
                </div>
              ) : null}
            </div>
            <Combobox
              name="crewId"
              label={t({ message: "Crew", context: "visit" })}
              options={crews
                .filter((crew) => crew.active)
                .map((crew) => ({ value: crew.id, label: crew.name }))}
              isOptional
            />
            <DatePicker
              name="visitDate"
              label={t({ message: "Day (Monday to Friday)", context: "visit" })}
            />
            <Select
              name="slot"
              label={t({ message: "Half day", context: "visit" })}
              helperText={
                wholeDay
                  ? t({
                      message: "This type always takes the whole day",
                      context: "visit"
                    })
                  : undefined
              }
              options={visitSlots.map((slot) => ({
                value: slot,
                label: slots[slot]
              }))}
            />
            <div className="md:col-span-2">
              <TextArea
                name="destination"
                label={t({ message: "Visit address", context: "visit" })}
              />
            </div>
            <div className="md:col-span-2">
              <TextArea
                name="notes"
                label={t({ message: "Notes", context: "visit" })}
              />
            </div>
            <Boolean
              name="billable"
              label={t({ message: "Billed to the customer", context: "visit" })}
            />
          </div>
          {refusal ? (
            <p role="alert" className="pt-4 text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </CardContent>
        <CardFooter>
          <Submit isDisabled={!permissions.has({ "service.visits": "Create" })}>
            {t({ message: "Schedule", context: "visit" })}
          </Submit>
        </CardFooter>
      </ValidatedForm>
    </Card>
  );
}
