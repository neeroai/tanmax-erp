// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm, useIsSubmitting } from "@carbon/form";
import {
  Button,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { type FormEvent, useId, useState } from "react";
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
  getCustomerVisitRequestOptions,
  getServiceVisit
} from "~/modules/service/service.server";
import {
  officeVisitRescheduleFormValidator,
  visitSlots
} from "~/modules/service/service.visits";
import { path } from "~/utils/path";
import type { Crew, ServiceVisitDetail } from "../../types";
import { useSubmissionGuard } from "./useSubmissionGuard";
import { useVisitAction } from "./useVisitAction";
import { useVisitSlotLabels } from "./VisitStatus";

type Booking = NonNullable<
  NonNullable<
    Awaited<ReturnType<typeof getServiceVisit>>["data"]
  >["legacyBooking"]
>;
type Options = NonNullable<
  Awaited<ReturnType<typeof getCustomerVisitRequestOptions>>["data"]
>;

type Props = {
  open: boolean;
  onClose: () => void;
  visit: ServiceVisitDetail;
  booking: Booking;
  options: Options;
  crews: Crew[];
  commandKey: string;
};

export function OfficeRescheduleDialog({
  open,
  onClose,
  visit,
  booking,
  options,
  crews,
  commandKey
}: Props) {
  const formId = useId();
  const action = path.to.serviceVisitAction(visit.id);
  const validating = useIsSubmitting(formId);
  const submitting = useFetchers().some(
    (item) =>
      item.state !== "idle" &&
      item.formAction === action &&
      item.formData?.get("intent") === "office-reschedule"
  );
  const guard = useSubmissionGuard(validating, submitting);
  const busy = validating || submitting || guard.guarded;
  return (
    <Modal
      open={open}
      onOpenChange={busy ? undefined : (next) => !next && onClose()}
    >
      <ModalContent>
        {/* Mounted only while open, so every opening starts from the booking. */}
        <OfficeRescheduleForm
          formId={formId}
          action={action}
          busy={busy}
          onSubmitCapture={(event) => {
            if (guard.pendingRef.current || busy) {
              event.preventDefault();
              event.stopPropagation();
            } else guard.begin();
          }}
          onClose={onClose}
          visit={visit}
          booking={booking}
          options={options}
          crews={crews}
          commandKey={commandKey}
        />
      </ModalContent>
    </Modal>
  );
}

function OfficeRescheduleForm({
  formId,
  action,
  busy,
  onSubmitCapture,
  onClose,
  visit,
  booking,
  options,
  crews,
  commandKey
}: Omit<Props, "open"> & {
  formId: string;
  action: string;
  busy: boolean;
  onSubmitCapture: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { t } = useLingui();
  const slots = useVisitSlotLabels();
  const { fetcher, isSubmitting, refusal } = useVisitAction(onClose);
  const rows = useInfiniteRows({
    initialRows: options.resources,
    infinite: {
      dataKey: "resources",
      nextCursor: options.nextCursor,
      pageUrl: path.to.serviceVisitOptions(visit.id)
    }
  });
  const [selected, setSelected] = useState(
    booking.resources.map((resource) => resource.externalId)
  );
  const allOptions = [...booking.resources, ...rows.rows]
    .filter(
      (resource, index, values) =>
        values.findIndex((item) => item.externalId === resource.externalId) ===
        index
    )
    .map((resource) => ({ value: resource.externalId, label: resource.name }));
  const chosen = allOptions.filter((option) => selected.includes(option.value));
  return (
    <ValidatedForm
      id={formId}
      method="post"
      action={action}
      validator={officeVisitRescheduleFormValidator}
      fetcher={fetcher}
      isReadOnly={busy}
      defaultValues={{
        intent: "office-reschedule",
        bookingId: booking.bookingId,
        expectedBookingVersion: booking.version,
        idempotencyKey: commandKey,
        requiredDate: visit.visitDate,
        slot: visit.slot,
        resourceIds: booking.resources.map((resource) => resource.externalId),
        primaryResourceId: booking.resources[0]?.externalId,
        crewId: visit.crewId ?? undefined,
        reason: ""
      }}
      onSubmitCapture={onSubmitCapture}
    >
      <ModalHeader>
        <ModalTitle>
          <Trans context="visit">Reschedule</Trans>
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <VStack spacing={4}>
          <p className="text-sm text-muted-foreground">
            <Trans context="visit">
              The current reservation remains active until the change is
              authorized.
            </Trans>
          </p>
          <p className="text-sm text-muted-foreground">
            {options.configuration?.timezone}
          </p>
          <Hidden name="intent" value="office-reschedule" />
          <Hidden name="bookingId" value={booking.bookingId} />
          <Hidden name="expectedBookingVersion" value={booking.version} />
          <Hidden name="idempotencyKey" value={commandKey} />
          <DatePicker
            name="requiredDate"
            label={t({
              message: "Day (Monday to Friday)",
              context: "visit"
            })}
          />
          <Select
            name="slot"
            label={t({ message: "Half day", context: "visit" })}
            options={visitSlots.map((slot) => ({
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
            options={allOptions}
            onChange={(values) =>
              setSelected(values.map((value) => value.value))
            }
          />
          {rows.hasMore || rows.loadError ? (
            <Button
              type="button"
              variant="secondary"
              isDisabled={busy || rows.isLoadingMore}
              onClick={() => (rows.loadError ? rows.retry() : rows.loadMore())}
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
          <TextArea
            name="reason"
            label={t({ message: "Reason", context: "visit" })}
          />
          {refusal ? <p role="alert">{refusal}</p> : null}
        </VStack>
      </ModalBody>
      <ModalFooter>
        <Button
          type="button"
          variant="secondary"
          onClick={onClose}
          isDisabled={busy}
        >
          <Trans>Back</Trans>
        </Button>
        <Submit
          formId={formId}
          isDisabled={busy || isSubmitting}
          withBlocker={false}
        >
          <Trans>Save</Trans>
        </Submit>
      </ModalFooter>
    </ValidatedForm>
  );
}
