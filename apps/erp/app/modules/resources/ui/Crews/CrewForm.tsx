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
  ModalDrawerDescription,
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
  Combobox,
  Hidden,
  Input,
  Submit,
  Supplier
} from "~/components/Form";
import { usePermissions } from "~/hooks";
import { crewValidator } from "~/modules/service/service.visits";
import { path } from "~/utils/path";

export default function CrewForm({
  initialValues,
  groups,
  open = true,
  onClose
}: {
  initialValues: Partial<z.input<typeof crewValidator>>;
  groups: { id: string; name: string }[];
  open?: boolean;
  onClose: () => void;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const id = initialValues.id as string | undefined;

  return (
    <ModalDrawerProvider type="drawer">
      <ModalDrawer open={open} onOpenChange={(next) => !next && onClose()}>
        <ModalDrawerContent>
          <ValidatedForm
            validator={crewValidator}
            method="post"
            action={id ? path.to.crew(id) : path.to.newCrew}
            defaultValues={initialValues}
            className="flex h-full flex-col"
          >
            <ModalDrawerHeader>
              <ModalDrawerTitle>
                {id
                  ? t({ message: "Edit crew", context: "visit" })
                  : t({ message: "New crew", context: "visit" })}
              </ModalDrawerTitle>
              <ModalDrawerDescription>
                {t({
                  message:
                    "A crew of employees points to their group. A contractor's crew has a supplier and no users.",
                  context: "visit"
                })}
              </ModalDrawerDescription>
            </ModalDrawerHeader>
            <ModalDrawerBody>
              <Hidden name="id" />
              <VStack spacing={4}>
                <Input
                  name="name"
                  label={t({ message: "Name", context: "visit" })}
                />
                <Combobox
                  name="groupId"
                  label={t({ message: "Group of employees", context: "visit" })}
                  options={groups.map((group) => ({
                    value: group.id,
                    label: group.name
                  }))}
                  isOptional
                />
                <Supplier
                  name="supplierId"
                  label={t({ message: "Contractor", context: "visit" })}
                  isOptional
                />
                <Input
                  name="phone"
                  label={t({ message: "Phone", context: "visit" })}
                  isOptional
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
                  isDisabled={!permissions.has({ "resources.crews": "Edit" })}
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
