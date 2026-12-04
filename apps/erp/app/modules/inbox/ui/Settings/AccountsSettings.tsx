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
import { Boolean, Hidden, Input, Select, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { accountIntentForm } from "../../inbox.models";
import type { InboxChannel } from "../../inbox.utils";
import type { InboxAccount } from "../../types";
import { useChannelLabel } from "../List/ChannelGlyph";
import RowAction from "./RowAction";

/** The mailboxes, numbers and social accounts the inbox receives on. */
export default function AccountsSettings({
  accounts
}: {
  accounts: InboxAccount[];
}) {
  const { t } = useLingui();
  const channelLabel = useChannelLabel();
  const permissions = usePermissions();
  const canEdit = permissions.has({ "inbox.settings": "Edit" });
  const canDelete = permissions.has({ "inbox.settings": "Full" });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const current = accounts.find((a) => a.id === editing);
  const channels = [
    { value: "Email", label: t`Email` },
    { value: "WhatsApp", label: t`WhatsApp` },
    { value: "Instagram", label: t`Instagram` },
    { value: "Messenger", label: t`Messenger` }
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Accounts`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {accounts.map((a) => (
            <li
              key={a.id}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <span className="min-w-0 truncate">
                {a.label} · {a.address}
              </span>
              <span className="flex items-center gap-2">
                <Badge variant="gray">
                  {channelLabel(a.channel as InboxChannel)}
                </Badge>
                {a.isDefault && <Badge variant="blue">{t`Default`}</Badge>}
                {!a.active && <Badge variant="yellow">{t`Inactive`}</Badge>}
                {canEdit && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setEditing(a.id)}
                  >
                    {t`Edit`}
                  </Button>
                )}
                {canDelete && (
                  <RowAction
                    action={path.to.inboxSettingsAccounts}
                    fields={{ intent: "delete", id: a.id }}
                    label={t`Delete`}
                    variant="destructive"
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
        {canEdit && editing === null && (
          <Button onClick={() => setEditing("new")}>{t`Add account`}</Button>
        )}
        {canEdit && editing !== null && (
          <ValidatedForm
            key={editing}
            validator={accountIntentForm}
            method="post"
            action={path.to.inboxSettingsAccounts}
            defaultValues={{
              intent: "save",
              id: current?.id,
              // Internal is a ticket origin, never an account.
              channel:
                current && current.channel !== "Internal"
                  ? current.channel
                  : "Email",
              address: current?.address ?? "",
              label: current?.label ?? "",
              showAsView: current?.showAsView ?? false,
              agentEnabled: current?.agentEnabled ?? false,
              classifyCaseTypes: current?.classifyCaseTypes ?? true,
              isDefault: current?.isDefault ?? false,
              active: current?.active ?? true
            }}
          >
            <Hidden name="intent" value="save" />
            <Hidden name="id" value={current?.id ?? ""} />
            <VStack spacing={4}>
              <Select name="channel" label={t`Channel`} options={channels} />
              <Input name="address" label={t`Address, number or account ID`} />
              <Input name="label" label={t`Label`} />
              <Boolean name="showAsView" label={t`Show as a view`} />
              <Boolean name="agentEnabled" label={t`Agent enabled`} />
              <Boolean
                name="classifyCaseTypes"
                label={t`The AI gives each case its type`}
              />
              <Boolean name="isDefault" label={t`Default account`} />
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
