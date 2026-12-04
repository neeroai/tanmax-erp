// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm, useIsSubmitting } from "@carbon/form";
import { Button } from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useId, useState } from "react";
import { useFetchers } from "react-router";
import {
  Combobox,
  DatePicker,
  Hidden,
  Input,
  MultiSelect,
  Select,
  Submit,
  TextArea
} from "~/components/Form";
import { useInfiniteRows } from "~/components/Table";
import type {
  getCustomerVisitRequest,
  getCustomerVisitRequestLocations,
  getCustomerVisitRequestOptions,
  getCrews,
  getVisitOrders
} from "~/modules/service/service.server";
import {
  resolveVisitRequestLocationFormValidator,
  scheduleVisitRequestFormValidator
} from "~/modules/service/service.visits";
import { path } from "~/utils/path";
import { useSubmissionGuard } from "./useSubmissionGuard";
import { useVisitAction } from "./useVisitAction";
import { useVisitSlotLabels } from "./VisitStatus";

type Request = NonNullable<
  Awaited<ReturnType<typeof getCustomerVisitRequest>>["data"]
>;
type Options = NonNullable<
  Awaited<ReturnType<typeof getCustomerVisitRequestOptions>>["data"]
>;
type Locations = NonNullable<
  Awaited<ReturnType<typeof getCustomerVisitRequestLocations>>["data"]
>;
type Crews = NonNullable<Awaited<ReturnType<typeof getCrews>>["data"]>;
type Orders = NonNullable<Awaited<ReturnType<typeof getVisitOrders>>["data"]>;

type Props = {
  request: Request;
  commandKey: string;
  options: Options;
  locations: Locations;
  crews: Crews;
  orders: Orders;
};

/** Customer-owned sites and company-reconciled resources stay paged. */
export default function RequestScheduling({
  request,
  commandKey,
  options,
  locations,
  crews,
  orders
}: Props) {
  const { t } = useLingui();
  const locationRows = useInfiniteRows({
    initialRows: locations.locations,
    infinite: {
      dataKey: "locations",
      nextCursor: locations.nextCursor,
      pageUrl: `${path.to.customerVisitRequestOptions(request.id)}?list=locations`
    }
  });
  const resourceRows = useInfiniteRows({
    initialRows: options.resources,
    infinite: {
      dataKey: "resources",
      nextCursor: options.nextCursor,
      pageUrl: `${path.to.customerVisitRequestOptions(request.id)}?list=resources`
    }
  });
  const [selected, setSelected] = useState<string[]>([]);
  const action = path.to.customerVisitRequest(request.id);
  const submitting = useFetchers().some(
    (item) => item.state !== "idle" && item.formAction === action
  );
  const locationFormId = useId();
  const scheduleFormId = useId();
  const locationValidating = useIsSubmitting(locationFormId);
  const scheduleValidating = useIsSubmitting(scheduleFormId);
  const locationGuard = useSubmissionGuard(locationValidating, submitting);
  const scheduleGuard = useSubmissionGuard(scheduleValidating, submitting);
  const locationAction = useVisitAction();
  const scheduleAction = useVisitAction();
  const busy =
    submitting ||
    locationValidating ||
    scheduleValidating ||
    locationGuard.guarded ||
    scheduleGuard.guarded ||
    locationAction.isSubmitting ||
    scheduleAction.isSubmitting;
  const slots = useVisitSlotLabels();
  const resourceOptions = resourceRows.rows.map((row) => ({
    value: row.externalId,
    label: row.name
  }));
  const chosen = resourceOptions.filter((option) =>
    selected.includes(option.value)
  );
  const orderOptions = orders.map((order) => ({
    value: order.id,
    label: order.salesOrderId
  }));
  if (
    request.salesOrderId &&
    !orderOptions.some((order) => order.value === request.salesOrderId)
  ) {
    orderOptions.push({
      value: request.salesOrderId,
      label: request.salesOrderId
    });
  }
  return (
    <>
      {!request.customerLocationId ? (
        <ValidatedForm
          id={locationFormId}
          method="post"
          action={action}
          validator={resolveVisitRequestLocationFormValidator}
          fetcher={locationAction.fetcher}
          isReadOnly={busy}
          defaultValues={{
            intent: "resolve",
            expectedVersion: request.version,
            idempotencyKey: commandKey
          }}
          onSubmitCapture={(event) => {
            if (locationGuard.pendingRef.current || busy) {
              event.preventDefault();
              event.stopPropagation();
            } else locationGuard.begin();
          }}
          className="flex flex-col gap-3 rounded-lg border p-4"
        >
          <h2 className="font-medium">
            <Trans>Customer Location</Trans>
          </h2>
          <Hidden name="intent" value="resolve" />
          <Hidden name="expectedVersion" value={request.version} />
          <Hidden name="idempotencyKey" value={commandKey} />
          <Select
            name="customerLocationId"
            label={t`Customer Location`}
            options={locationRows.rows.map((location) => ({
              value: location.id,
              label: location.name
            }))}
          />
          {locationRows.hasMore || locationRows.loadError ? (
            <Button
              type="button"
              variant="secondary"
              isDisabled={busy || locationRows.isLoadingMore}
              onClick={() =>
                locationRows.loadError
                  ? locationRows.retry()
                  : locationRows.loadMore()
              }
            >
              <Trans>Load more</Trans>
            </Button>
          ) : null}
          {locationAction.refusal ? (
            <p role="alert">{locationAction.refusal}</p>
          ) : null}
          <Submit formId={locationFormId} isDisabled={busy} withBlocker={false}>
            <Trans>Save</Trans>
          </Submit>
        </ValidatedForm>
      ) : null}
      {request.customerLocationId && options.configuration ? (
        <ValidatedForm
          id={scheduleFormId}
          method="post"
          action={action}
          validator={scheduleVisitRequestFormValidator}
          fetcher={scheduleAction.fetcher}
          isReadOnly={busy}
          defaultValues={{
            intent: "schedule",
            expectedVersion: request.version,
            idempotencyKey: commandKey,
            slot: "Morning",
            resourceIds: [],
            title: request.description,
            orderId: request.salesOrderId ?? undefined
          }}
          onSubmitCapture={(event) => {
            if (scheduleGuard.pendingRef.current || busy) {
              event.preventDefault();
              event.stopPropagation();
            } else scheduleGuard.begin();
          }}
          className="flex flex-col gap-3 rounded-lg border p-4"
        >
          <h2 className="font-medium">
            {request.requestType === "reschedule" ? (
              <Trans context="visit">Reschedule visit</Trans>
            ) : (
              <Trans context="visit">Schedule visit</Trans>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {options.configuration.timezone}
          </p>
          <Hidden name="intent" value="schedule" />
          <Hidden name="expectedVersion" value={request.version} />
          {request.requestType === "reschedule" &&
          request.bookingVersion !== null ? (
            <Hidden
              name="expectedBookingVersion"
              value={request.bookingVersion}
            />
          ) : null}
          <Hidden name="idempotencyKey" value={commandKey} />
          <DatePicker
            name="requiredDate"
            label={t({ message: "Day (Monday to Friday)", context: "visit" })}
          />
          <Select
            name="slot"
            label={t({ message: "Half day", context: "visit" })}
            options={(["Morning", "Afternoon", "Day"] as const).map((slot) => ({
              value: slot,
              label: slots[slot]
            }))}
          />
          <Input
            type="datetime-local"
            name="holdExpiresAt"
            label={t`Reservation expires`}
          />
          <MultiSelect
            name="resourceIds"
            label={t`Resources`}
            options={resourceOptions}
            onChange={(values) =>
              setSelected(values.map((value) => value.value))
            }
          />
          {resourceRows.hasMore || resourceRows.loadError ? (
            <Button
              type="button"
              variant="secondary"
              isDisabled={busy || resourceRows.isLoadingMore}
              onClick={() =>
                resourceRows.loadError
                  ? resourceRows.retry()
                  : resourceRows.loadMore()
              }
            >
              <Trans>Load more</Trans>
            </Button>
          ) : null}
          <Select
            name="primaryResourceId"
            label={t`Primary resource`}
            options={chosen}
          />
          <Combobox
            name="crewId"
            label={t({ message: "Crew", context: "visit" })}
            isOptional
            options={crews
              .filter((crew) => crew.active)
              .map((crew) => ({ value: crew.id, label: crew.name }))}
          />
          {request.requestType === "initial" ? (
            <>
              <Combobox
                name="orderId"
                label={t({ message: "Order", context: "visit" })}
                isOptional
                options={orderOptions}
              />
              <Input name="title" label={t`Title`} />
              <TextArea
                name="instructions"
                label={t`Instructions`}
                isOptional
              />
              <TextArea name="destination" label={t`Destination`} isOptional />
            </>
          ) : (
            <>
              {request.salesOrderId ? (
                <Hidden name="orderId" value={request.salesOrderId} />
              ) : null}
              <Hidden name="title" value={request.description} />
            </>
          )}
          {scheduleAction.refusal ? (
            <p role="alert">{scheduleAction.refusal}</p>
          ) : null}
          <Submit formId={scheduleFormId} isDisabled={busy} withBlocker={false}>
            <Trans>Save</Trans>
          </Submit>
        </ValidatedForm>
      ) : null}
      {request.customerLocationId && !options.configuration ? (
        <p role="alert">{t`Schedule configuration is required`}</p>
      ) : null}
    </>
  );
}
