// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only
// (route employees.$employeeId.tsx; sibling: EmployeeTypeForm).

import { type Level, levelOf, PAGES } from "@carbon/database/access";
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
import { useMemo, useState } from "react";
import { Avatar } from "~/components";
import { Hidden, Select, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { employeeValidator } from "~/modules/users/users.models";
import { path } from "~/utils/path";
import AccessGrid from "../components/AccessGrid";

type RoleGrant = StoredGrant & { employeeTypeId: string };

type EmployeePermissionsFormProps = {
  employee: { name: string; email: string | null; avatarUrl: string | null };
  employeeTypes: { id: string; name: string; admin: boolean }[];
  /** Every role's grants, so the grid shows what a new type would give. */
  roleGrants: readonly RoleGrant[];
  /** The person's resolved access today (read-only context). */
  effectiveAccess: readonly { page: string; level: Level }[];
  initialValues: {
    id: string;
    employeeType: string;
    grants: readonly StoredGrant[];
  };
};

const EmployeePermissionsForm = ({
  employee,
  employeeTypes,
  roleGrants,
  initialValues
}: EmployeePermissionsFormProps) => {
  const { t } = useLingui();
  const permissions = usePermissions();
  const dialog = useRouteDialog();
  const onClose = dialog.close;
  const isDisabled = !permissions.has({ "users.accounts": "Edit" });

  // The person's own grants and chosen type: the user's input, not a copy of
  // loader data (the route remounts the form per person via `key`).
  const [employeeTypeId, setEmployeeTypeId] = useState(
    initialValues.employeeType
  );
  const [grants, setGrants] = useState<StoredGrant[]>([
    ...initialValues.grants
  ]);

  const type = employeeTypes.find((option) => option.id === employeeTypeId);

  // What a page holds without a page override of the person: their own
  // module grant first, then the chosen role's (the order levelOf resolves).
  const inherited = useMemo(() => {
    const subject = {
      admin: type?.admin ?? false,
      grants: [
        ...grants
          .filter((grant) => grant.page === null)
          .map((grant) => ({ ...grant, subject: "person" as const })),
        ...roleGrants
          .filter((grant) => grant.employeeTypeId === employeeTypeId)
          .map((grant) => ({ ...grant, subject: "role" as const }))
      ]
    };
    return Object.fromEntries(
      PAGES.map((page) => [page.id, levelOf(subject, page.id).level])
    );
  }, [employeeTypeId, grants, roleGrants, type?.admin]);

  return (
    <Drawer
      open={dialog.open}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DrawerContent size="lg">
        <ValidatedForm
          validator={employeeValidator}
          method="post"
          action={path.to.employeeAccount(initialValues.id)}
          defaultValues={{
            id: initialValues.id,
            employeeType: initialValues.employeeType
          }}
          className="flex h-full flex-col"
        >
          <DrawerHeader>
            <DrawerTitle>
              <Trans>Edit Permissions</Trans>
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            <Hidden name="id" />
            <Hidden name="grants" value={JSON.stringify(grants)} />
            <VStack spacing={4}>
              <HStack spacing={3}>
                <Avatar
                  size="md"
                  name={employee.name}
                  path={employee.avatarUrl}
                />
                <VStack spacing={0}>
                  <span className="font-medium">{employee.name}</span>
                  {employee.email && (
                    <span className="text-sm text-muted-foreground">
                      {employee.email}
                    </span>
                  )}
                </VStack>
              </HStack>
              <Select
                name="employeeType"
                label={t`Employee Type`}
                options={employeeTypes.map((option) => ({
                  label: option.name,
                  value: option.id
                }))}
                onChange={(option) => setEmployeeTypeId(option?.value ?? "")}
                isReadOnly={isDisabled}
              />
              {type?.admin ? (
                <Alert>
                  <AlertTitle>
                    <Trans>Every permission</Trans>
                  </AlertTitle>
                  <AlertDescription>
                    <Trans>
                      The Admin type holds Full access to every module, so the
                      person needs no grants of their own.
                    </Trans>
                  </AlertDescription>
                </Alert>
              ) : (
                <AccessGrid
                  value={grants}
                  onChange={setGrants}
                  label={t`Overrides for this person`}
                  inherited={inherited}
                  isDisabled={isDisabled}
                />
              )}
            </VStack>
          </DrawerBody>
          <DrawerFooter>
            <HStack>
              <Submit isDisabled={isDisabled}>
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

export default EmployeePermissionsForm;
