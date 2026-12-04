// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  VStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { Boolean, Employee, Input, Submit, TextArea } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import { generalSettingsForm } from "../../inbox.models";
import type { InboxSettingsData } from "../Conversation/types";

const trim = (time: string) => time.slice(0, 5);

/** Who closes, the response clock, the business week and the default assignee. */
export default function GeneralSettingsForm({
  settings
}: {
  settings: InboxSettingsData;
}) {
  const { t } = useLingui();
  const permissions = usePermissions();
  const canEdit = permissions.has({ "inbox.settings": "Edit" });
  const days = [t`Mon`, t`Tue`, t`Wed`, t`Thu`, t`Fri`, t`Sat`, t`Sun`];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`General`}</CardTitle>
      </CardHeader>
      <CardContent>
        <ValidatedForm
          validator={generalSettingsForm}
          method="post"
          action={path.to.inboxSettingsGeneral}
          defaultValues={{
            onlyAuthorizerCloses: settings.onlyAuthorizerCloses,
            responseHours: settings.responseHours,
            reviewDays: settings.reviewDays,
            businessHoursStart: trim(settings.businessHoursStart),
            businessHoursEnd: trim(settings.businessHoursEnd),
            defaultAssignee: settings.defaultAssignee ?? "",
            teamDomainsText: settings.teamDomains.join("\n")
          }}
        >
          <VStack spacing={4}>
            <Boolean
              name="onlyAuthorizerCloses"
              label={t`Only authorizers close tickets`}
              isDisabled={!canEdit}
            />
            <Input
              name="responseHours"
              type="number"
              label={t`Response time (business hours)`}
              isDisabled={!canEdit}
            />
            <Input
              name="reviewDays"
              type="number"
              label={t`Review after (days)`}
              isDisabled={!canEdit}
            />
            <div className="grid w-full grid-cols-2 gap-4">
              <Input
                name="businessHoursStart"
                type="time"
                label={t`Business hours start`}
                isDisabled={!canEdit}
              />
              <Input
                name="businessHoursEnd"
                type="time"
                label={t`Business hours end`}
                isDisabled={!canEdit}
              />
            </div>
            <fieldset className="w-full" disabled={!canEdit}>
              <legend className="mb-1 text-sm font-medium">{t`Business days`}</legend>
              <div className="flex flex-wrap gap-3">
                {days.map((label, index) => (
                  <label
                    key={label}
                    className="flex items-center gap-1.5 text-sm"
                  >
                    <input
                      type="checkbox"
                      name="businessDays"
                      value={index + 1}
                      defaultChecked={settings.businessDays.includes(index + 1)}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Employee
              name="defaultAssignee"
              type="assignee"
              label={t`Default assignee`}
              isReadOnly={!canEdit}
            />
            <TextArea
              name="teamDomainsText"
              label={t`Team email domains`}
              isDisabled={!canEdit}
            />
            <p className="text-xs text-muted-foreground">
              {t`One per line. Mail from these domains is internal.`}
            </p>
            <Submit isDisabled={!canEdit}>{t`Save`}</Submit>
          </VStack>
        </ValidatedForm>
      </CardContent>
    </Card>
  );
}
