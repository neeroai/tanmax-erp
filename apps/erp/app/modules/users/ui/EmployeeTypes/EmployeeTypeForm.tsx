// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only (sibling: GroupsForm).

import type { Action } from "@carbon/database/access";
import type { StoredGrant } from "@carbon/database/access-write";
import { ValidatedForm } from "@carbon/form";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Drawer,
  DrawerBody,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  HStack,
  useRouteDialog,
  VStack
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useState } from "react";
import { Hidden, Input, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { employeeTypeValidator } from "~/modules/users/users.models";
import { path } from "~/utils/path";
import AccessGrid from "../components/AccessGrid";

type EmployeeTypeFormProps = {
  initialValues: {
    id?: string;
    name: string;
    grants: readonly StoredGrant[];
  };
  /** The Admin type holds every permission by itself and takes no grants. */
  isAdmin?: boolean;
  /** Pages whose stored level was converted and now allows more actions. */
  convertedGrowth?: { id: string; gained: readonly Action[] }[];
};

const EmployeeTypeForm = ({
  initialValues,
  isAdmin = false,
  convertedGrowth = []
}: EmployeeTypeFormProps) => {
  const { t } = useLingui();
  const permissions = usePermissions();
  const dialog = useRouteDialog();
  const onClose = dialog.close;

  const isEditing = !!initialValues.id;
  const isDisabled = isEditing
    ? !permissions.has({ "users.employeeTypes": "Edit" })
    : !permissions.has({ "users.employeeTypes": "Create" });

  // The grants being edited; the route remounts the form for another type.
  const [grants, setGrants] = useState<StoredGrant[]>([
    ...initialValues.grants
  ]);

  return (
    <Drawer
      open={dialog.open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerContent size="lg">
        <ValidatedForm
          validator={employeeTypeValidator}
          method="post"
          action={
            isEditing
              ? path.to.employeeType(initialValues.id!)
              : path.to.newEmployeeType
          }
          defaultValues={{
            id: initialValues.id,
            name: initialValues.name
          }}
          className="flex h-full flex-col"
        >
          <DrawerHeader>
            <DrawerTitle>
              {isEditing ? (
                <Trans>Edit Employee Type</Trans>
              ) : (
                <Trans>New Employee Type</Trans>
              )}
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <Hidden name="id" />
            <Hidden name="grants" value={JSON.stringify(grants)} />
            <VStack spacing={4}>
              <Input name="name" label={t`Name`} />
              {isAdmin ? (
                <Alert>
                  <AlertTitle>
                    <Trans>Every permission</Trans>
                  </AlertTitle>
                  <AlertDescription>
                    <Trans>
                      The Admin type holds Full access to every module by
                      itself, so it takes no grants.
                    </Trans>
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  {convertedGrowth.length > 0 && (
                    <Alert>
                      <AlertTitle>
                        <Trans>Converted permissions</Trans>
                      </AlertTitle>
                      <AlertDescription>
                        <Trans>
                          {convertedGrowth.length} pages now allow more actions
                          than before the conversion. Review them before you
                          save.
                        </Trans>
                      </AlertDescription>
                    </Alert>
                  )}
                  <AccessGrid
                    value={grants}
                    onChange={setGrants}
                    label={t`Access`}
                    isDisabled={isDisabled}
                  />
                </>
              )}
            </VStack>
          </DrawerBody>
          <DrawerFooter>
            <HStack>
              <Submit isDisabled={isDisabled || isAdmin}>
                <Trans>Save</Trans>
              </Submit>
              <Button size="md" variant="solid" onClick={onClose}>
                <Trans>Cancel</Trans>
              </Button>
            </HStack>
          </DrawerFooter>
        </ValidatedForm>
      </DrawerContent>
    </Drawer>
  );
};

export default EmployeeTypeForm;
