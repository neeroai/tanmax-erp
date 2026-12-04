// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HStack,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { useState } from "react";
import EmployeeAvatar from "~/components/EmployeeAvatar";
import { Boolean, Employee, Hidden, Input, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { caseTypeIntentForm } from "../../inbox.models";
import type { InboxCaseType } from "../../types";
import RowAction from "./RowAction";

/** The kinds of case a ticket can be filed under, each with a default owner. */
export default function CaseTypesSettings({
  caseTypes
}: {
  caseTypes: InboxCaseType[];
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const canEdit = permissions.has({ "inbox.settings": "Edit" });
  const canDelete = permissions.has({ "inbox.settings": "Full" });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const current = caseTypes.find((c) => c.id === editing);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Case types`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {caseTypes.map((c) => (
            <li
              key={c.id}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate">{c.name}</span>
                {c.defaultAssignee && (
                  <EmployeeAvatar employeeId={c.defaultAssignee} />
                )}
              </span>
              <span className="flex items-center gap-2">
                {!c.active && <Badge variant="yellow">{t`Inactive`}</Badge>}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditing(c.id)}
                  >
                    {t`Edit`}
                  </Button>
                )}
                {canDelete && (
                  <RowAction
                    action={path.to.inboxSettingsCaseTypes}
                    fields={{ intent: "delete", id: c.id }}
                    label={t`Delete`}
                    variant="destructive"
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
        {canEdit && editing === null && (
          <Button onClick={() => setEditing("new")}>{t`Add case type`}</Button>
        )}
        {canEdit && editing !== null && (
          <ValidatedForm
            key={editing}
            validator={caseTypeIntentForm}
            method="post"
            action={path.to.inboxSettingsCaseTypes}
            defaultValues={{
              intent: "save",
              id: current?.id,
              name: current?.name ?? "",
              defaultAssignee: current?.defaultAssignee ?? "",
              active: current?.active ?? true
            }}
          >
            <Hidden name="intent" value="save" />
            <Hidden name="id" value={current?.id ?? ""} />
            <VStack spacing={4}>
              <Input name="name" label={t`Name`} />
              <Employee
                name="defaultAssignee"
                type="assignee"
                label={t`Default owner`}
              />
              <Boolean name="active" label={t`Active`} />
              <HStack>
                <Submit>{t`Save`}</Submit>
                <Button variant="solid" onClick={() => setEditing(null)}>
                  {t`Cancel`}
                </Button>
              </HStack>
            </VStack>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}
