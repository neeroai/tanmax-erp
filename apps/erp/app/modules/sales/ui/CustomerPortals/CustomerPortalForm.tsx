// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  HStack,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { z } from "zod";
import { Customer, DatePicker, Hidden, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { customerPortalValidator } from "~/modules/sales/sales.models";
import { path } from "~/utils/path";

type Props = {
  initialValues: z.infer<typeof customerPortalValidator>;
  open?: boolean;
  onClose: () => void;
};

export default function CustomerPortalForm({
  initialValues,
  open = true,
  onClose
}: Props) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const isEditing = initialValues.id !== undefined;
  return (
    <Drawer
      open={open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerContent>
        <ValidatedForm
          validator={customerPortalValidator}
          method="post"
          action={
            isEditing
              ? path.to.customerPortal(initialValues.id!)
              : path.to.newCustomerPortal
          }
          defaultValues={initialValues}
          className="flex flex-col h-full"
        >
          <DrawerHeader>
            <DrawerTitle>
              {isEditing ? (
                <Trans>Edit Customer Portal</Trans>
              ) : (
                <Trans>New Customer Portal</Trans>
              )}
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <Hidden name="id" />
            <VStack spacing={4}>
              <Customer name="customerId" label={t`Customer`} />
              <DatePicker name="expiresOn" label={t`Expires On (optional)`} />
            </VStack>
          </DrawerBody>
          <DrawerFooter>
            <HStack>
              <Submit
                isDisabled={
                  !permissions.has({
                    "sales.portals": isEditing ? "Edit" : "Create"
                  })
                }
              >
                <Trans>Save</Trans>
              </Submit>
              <Button variant="solid" onClick={onClose}>
                <Trans>Cancel</Trans>
              </Button>
            </HStack>
          </DrawerFooter>
        </ValidatedForm>
      </DrawerContent>
    </Drawer>
  );
}
