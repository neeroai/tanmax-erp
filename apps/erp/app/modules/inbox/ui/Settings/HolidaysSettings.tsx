// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { ValidatedForm } from "@carbon/form";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  HStack
} from "@carbon/react";
import { useLingui } from "@lingui/react/macro";
import { z } from "zod";
import { zfd } from "zod-form-data";
import { DateTime } from "~/components/DateTime";
import { DatePicker, Hidden, Input, Submit } from "~/components/Form";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import RowAction from "./RowAction";

const addForm = z.object({
  intent: zfd.text(z.literal("add")),
  date: zfd.text(z.string().min(1, "Pick the day")),
  name: zfd.text(z.string().trim().min(1, "Name the holiday").max(100))
});

/** The days the response clock skips. */
export default function HolidaysSettings({
  holidays
}: {
  holidays: { date: string; name: string }[];
}) {
  const { t } = useLingui();
  const canEdit = usePermissions().has({ "inbox.settings": "Edit" });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t`Holidays`}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y">
          {holidays.map((h) => (
            <li
              key={h.date}
              className="flex items-center justify-between py-2 text-sm"
            >
              <span>
                <DateTime value={h.date.slice(0, 10)} variant="date" /> ·{" "}
                {h.name}
              </span>
              {canEdit && (
                <RowAction
                  action={path.to.inboxSettingsHolidays}
                  fields={{ intent: "remove", date: h.date.slice(0, 10) }}
                  label={t`Remove`}
                />
              )}
            </li>
          ))}
        </ul>
        {canEdit && (
          <ValidatedForm
            validator={addForm}
            method="post"
            action={path.to.inboxSettingsHolidays}
            defaultValues={{ intent: "add", date: "", name: "" }}
          >
            <Hidden name="intent" value="add" />
            <HStack className="items-end" spacing={4}>
              <DatePicker name="date" label={t`Day`} />
              <Input name="name" label={t`Name`} />
              <Submit>{t`Add`}</Submit>
            </HStack>
          </ValidatedForm>
        )}
      </CardContent>
    </Card>
  );
}
