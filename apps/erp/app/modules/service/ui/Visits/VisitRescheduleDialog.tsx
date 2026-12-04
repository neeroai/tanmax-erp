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
import { useLingui } from "@lingui/react/macro";
import { useId } from "react";
import { useFetchers } from "react-router";
import {
  Combobox,
  DatePicker,
  Hidden,
  Select,
  Submit,
  TextArea
} from "~/components/Form";
import { path } from "~/utils/path";
import { visitRescheduleValidator, visitSlots } from "../../service.visits";
import type { Crew, ServiceVisitDetail } from "../../types";
import { useSubmissionGuard } from "./useSubmissionGuard";
import { useVisitAction } from "./useVisitAction";
import { useVisitSlotLabels } from "./VisitStatus";

/** Moves a visit to another day, half day or crew, with the reason. */
export function VisitRescheduleDialog({
  open,
  onClose,
  visit,
  crews,
  required
}: {
  open: boolean;
  onClose: () => void;
  visit: ServiceVisitDetail;
  crews: Crew[];
  required: boolean;
}) {
  const formId = useId();
  const validating = useIsSubmitting(formId);
  const submitting = useFetchers().some(
    (fetcher) =>
      fetcher.state !== "idle" &&
      fetcher.formAction === path.to.serviceVisitAction(visit.id) &&
      fetcher.formData?.get("intent") === "reschedule"
  );
  const guard = useSubmissionGuard(validating, submitting);
  const busy = validating || submitting || guard.guarded;
  const close = () => {
    if (!guard.pendingRef.current && !validating && !submitting) onClose();
  };
  return (
    <Modal
      open={open}
      onOpenChange={busy ? undefined : (next) => !next && close()}
    >
      <ModalContent>
        <RescheduleForm
          formId={formId}
          busy={busy}
          onClose={close}
          onDone={onClose}
          onSubmitCapture={guard.begin}
          visit={visit}
          crews={crews}
          required={required}
        />
      </ModalContent>
    </Modal>
  );
}

function RescheduleForm({
  formId,
  busy,
  onSubmitCapture,
  onDone,
  onClose,
  visit,
  crews,
  required
}: {
  formId: string;
  busy: boolean;
  onSubmitCapture: () => void;
  onDone: () => void;
  onClose: () => void;
  visit: ServiceVisitDetail;
  crews: Crew[];
  required: boolean;
}) {
  const { t } = useLingui();
  const slots = useVisitSlotLabels();
  const { fetcher, isSubmitting, refusal } = useVisitAction(onDone);

  return (
    <ValidatedForm
      id={formId}
      onSubmitCapture={onSubmitCapture}
      isReadOnly={busy}
      method="post"
      action={path.to.serviceVisitAction(visit.id)}
      validator={visitRescheduleValidator}
      defaultValues={{
        visitDate: visit.visitDate,
        slot: visit.slot,
        crewId: visit.crewId ?? undefined,
        reason: ""
      }}
      fetcher={fetcher}
    >
      <ModalHeader>
        <ModalTitle>
          {t({ message: "Reschedule", context: "visit" })}
        </ModalTitle>
      </ModalHeader>
      <ModalBody>
        <VStack spacing={4}>
          <p className="text-sm text-muted-foreground">
            {required
              ? t({
                  message:
                    "The visit keeps its half day until the change is authorized.",
                  context: "visit"
                })
              : t({
                  message: "This visit closes and a new one takes its place.",
                  context: "visit"
                })}
          </p>
          <Hidden name="intent" value="reschedule" />
          <DatePicker
            name="visitDate"
            label={t({ message: "Day (Monday to Friday)", context: "visit" })}
          />
          <Select
            name="slot"
            label={t({ message: "Half day", context: "visit" })}
            options={visitSlots.map((slot) => ({
              value: slot,
              label: slots[slot]
            }))}
          />
          <Combobox
            name="crewId"
            label={t({ message: "Crew", context: "visit" })}
            options={crews
              .filter((crew) => crew.active)
              .map((crew) => ({ value: crew.id, label: crew.name }))}
            isOptional
          />
          <TextArea
            name="reason"
            label={t({ message: "Reason", context: "visit" })}
          />
          {refusal ? (
            <p role="alert" className="text-sm text-destructive">
              {refusal}
            </p>
          ) : null}
        </VStack>
      </ModalBody>
      <ModalFooter>
        <Button
          type="button"
          variant="secondary"
          size="lg"
          isDisabled={busy}
          onClick={onClose}
        >
          {t({ message: "Back", context: "visit" })}
        </Button>
        <Submit
          size="lg"
          isLoading={busy || isSubmitting}
          isDisabled={busy || isSubmitting}
          withBlocker={false}
          hideShortcutKey
        >
          {t({ message: "Reschedule", context: "visit" })}
        </Submit>
      </ModalFooter>
    </ValidatedForm>
  );
}
