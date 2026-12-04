// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only
// (EmployeesTable, route bulk-edit-permissions.tsx; sibling: DeactivateUsersModal).

import type { StoredGrant } from "@carbon/database/access-write";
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
import { useState } from "react";
import { Hidden, Radios, Submit } from "~/components/Form";
import { UserSelect } from "~/components/Selectors";
import {
  type AllMatchingSelection,
  allMatchingRequest
} from "~/components/Table";
import {
  bulkPermissionsAllMatchingValidator,
  bulkPermissionsValidator
} from "~/modules/users/users.models";
import { path } from "~/utils/path";
import AccessGrid from "../components/AccessGrid";
import {
  AllMatchingUsersNote,
  type BulkUserActionFetcher
} from "../components/AllMatchingUsers";

type BulkEditPermissionsFormProps = {
  userIds: string[];
  isOpen: boolean;
  /** Set when the edit applies to every matching user of the list. */
  allMatching?: AllMatchingSelection | null;
  /** Posts the every-matching-user request; the table owns it. */
  allMatchingFetcher?: BulkUserActionFetcher;
  onClose: () => void;
};

const BulkEditPermissionsForm = ({
  userIds,
  isOpen,
  allMatching,
  allMatchingFetcher,
  onClose
}: BulkEditPermissionsFormProps) => {
  const { t } = useLingui();
  // The levels being chosen; cleared on close so the next selection starts empty.
  const [grants, setGrants] = useState<StoredGrant[]>([]);
  const close = () => {
    setGrants([]);
    onClose();
  };

  return (
    <Drawer
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DrawerContent size="lg">
        <ValidatedForm
          method="post"
          action={path.to.bulkEditPermissions}
          validator={
            allMatching
              ? bulkPermissionsAllMatchingValidator
              : bulkPermissionsValidator
          }
          defaultValues={{ editType: "add" }}
          // Every matching user runs in the background: the route answers
          // data, not a redirect, so it posts through the table's fetcher.
          fetcher={allMatching ? allMatchingFetcher : undefined}
          onSubmit={close}
          className="flex h-full flex-col"
        >
          <DrawerHeader>
            <DrawerTitle>
              <Trans>Edit Permissions</Trans>
            </DrawerTitle>
          </DrawerHeader>
          <DrawerBody>
            {allMatching && (
              <input
                type="hidden"
                name="allMatching"
                value={JSON.stringify(allMatchingRequest(allMatching))}
              />
            )}
            {(allMatching ? [] : userIds).map((id, index) => (
              <input
                key={id}
                type="hidden"
                name={`userIds[${index}]`}
                value={id}
              />
            ))}
            <Hidden name="grants" value={JSON.stringify(grants)} />
            <VStack spacing={4}>
              {allMatching ? (
                <AllMatchingUsersNote />
              ) : (
                <UserSelect value={userIds} readOnly isMulti />
              )}
              <Radios
                name="editType"
                label={t`How to apply`}
                options={[
                  {
                    label: t`Add: raise a level, never lower one`,
                    value: "add"
                  },
                  {
                    label: t`Update: set exactly these levels`,
                    value: "update"
                  }
                ]}
              />
              <AccessGrid
                value={grants}
                onChange={setGrants}
                label={t`Access`}
              />
            </VStack>
          </DrawerBody>
          <DrawerFooter>
            <HStack>
              <Submit>
                <Trans>Save</Trans>
              </Submit>
              <Button size="md" variant="solid" onClick={close}>
                <Trans>Cancel</Trans>
              </Button>
            </HStack>
          </DrawerFooter>
        </ValidatedForm>
      </DrawerContent>
    </Drawer>
  );
};

export default BulkEditPermissionsForm;
