// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Button,
  HStack,
  ModalDrawer,
  ModalDrawerBody,
  ModalDrawerContent,
  ModalDrawerFooter,
  ModalDrawerHeader,
  ModalDrawerProvider,
  ModalDrawerTitle,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import type { z } from "zod";
import {
  Boolean,
  Hidden,
  Input,
  Number as NumberField,
  Select,
  Submit,
  TextArea
} from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import {
  completionPolicyValidator,
  visitKinds,
  visitTypeValidator
} from "../../service.visits";
import { useVisitKindLabels } from "./VisitStatus";

export default function VisitTypeForm({
  initialValues,
  open = true,
  onClose
}: {
  initialValues: Partial<z.output<typeof visitTypeValidator>> & {
    requiresSignature?: boolean;
    completionPolicy?: unknown;
  };
  open?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const kinds = useVisitKindLabels();
  const id = initialValues.id as string | undefined;
  const parsedPolicy = completionPolicyValidator.safeParse(
    initialValues.completionPolicy
  );
  const policy = parsedPolicy.success
    ? parsedPolicy.data
    : { checklist: [], before: 0, after: 0, general: 0 };

  return (
    <ModalDrawerProvider type="drawer">
      <ModalDrawer open={open} onOpenChange={(next) => !next && onClose()}>
        <ModalDrawerContent>
          <ValidatedForm
            validator={visitTypeValidator}
            method="post"
            action={
              id ? path.to.serviceVisitType(id) : path.to.newServiceVisitType
            }
            defaultValues={{
              ...initialValues,
              signatureRequirement: initialValues.requiresSignature
                ? "required"
                : "optional",
              completionConfigured: "yes",
              completionChecklist: policy.checklist.join("\n"),
              completionBefore: policy.before,
              completionAfter: policy.after,
              completionGeneral: policy.general
            }}
            className="flex h-full flex-col"
          >
            <ModalDrawerHeader>
              <ModalDrawerTitle>
                {id
                  ? t({ message: "Edit visit type", context: "visit" })
                  : t({ message: "New visit type", context: "visit" })}
              </ModalDrawerTitle>
            </ModalDrawerHeader>
            <ModalDrawerBody>
              <Hidden name="id" />
              <Hidden name="completionConfigured" />
              <VStack spacing={4}>
                <Input
                  name="name"
                  label={t({ message: "Name", context: "visit" })}
                />
                <Select
                  name="kind"
                  label={t({ message: "Rules of", context: "visit" })}
                  options={visitKinds.map((kind) => ({
                    value: kind,
                    label: kinds[kind]
                  }))}
                />
                <TextArea
                  name="completionChecklist"
                  label={t({
                    message: "Checklist, one item per line",
                    context: "visit"
                  })}
                  rows={5}
                />
                <NumberField
                  name="completionBefore"
                  minValue={0}
                  maxValue={20}
                  step={1}
                  label={t({
                    message: "Required before photos",
                    context: "visit"
                  })}
                />
                <NumberField
                  name="completionAfter"
                  minValue={0}
                  maxValue={20}
                  step={1}
                  label={t({
                    message: "Required after photos",
                    context: "visit"
                  })}
                />
                <NumberField
                  name="completionGeneral"
                  minValue={0}
                  maxValue={20}
                  step={1}
                  label={t({
                    message: "Required general photos",
                    context: "visit"
                  })}
                />
                <NumberField
                  name="durationMinutes"
                  label={t({ message: "Minutes", context: "visit" })}
                  minValue={1}
                  step={1}
                />
                <NumberField
                  name="sortOrder"
                  label={t({
                    message: "Position in the list",
                    context: "visit"
                  })}
                  minValue={0}
                  step={1}
                />
                <Boolean
                  name="wholeDay"
                  label={t({
                    message: "Takes the whole day",
                    context: "visit"
                  })}
                />
                <Select
                  name="signatureRequirement"
                  label={t({ message: "Customer signature", context: "visit" })}
                  options={[
                    {
                      value: "optional",
                      label: t({ message: "Optional", context: "visit" })
                    },
                    {
                      value: "required",
                      label: t({
                        message: "Required before reporting",
                        context: "visit"
                      })
                    }
                  ]}
                />
                <Boolean
                  name="active"
                  label={t({ message: "In use", context: "visit" })}
                />
              </VStack>
            </ModalDrawerBody>
            <ModalDrawerFooter>
              <HStack>
                <Submit
                  isDisabled={
                    !permissions.has({ "service.visitTypes": "Edit" })
                  }
                >
                  {t({ message: "Save", context: "visit" })}
                </Submit>
                <Button size="md" variant="solid" onClick={onClose}>
                  {t({ message: "Back", context: "visit" })}
                </Button>
              </HStack>
            </ModalDrawerFooter>
          </ValidatedForm>
        </ModalDrawerContent>
      </ModalDrawer>
    </ModalDrawerProvider>
  );
}
