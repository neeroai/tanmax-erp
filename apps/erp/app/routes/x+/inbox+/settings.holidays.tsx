// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { holidayForm } from "~/modules/inbox/inbox.models";
import HolidaysSettings from "~/modules/inbox/ui/Settings/HolidaysSettings";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "inbox.settings": "View" });
  const holidays = await api.inbox.listInboxHolidays({});
  if (holidays.error)
    throw new Response("The holidays could not be read.", { status: 500 });
  return { holidays: holidays.data };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(holidayForm).request(args);
  if ("invalid" in input) return input.invalid;
  const { intent, date, name } = input.data;
  const { api } = await authorize(args.request);
  const result =
    intent === "add"
      ? await api.inbox.addInboxHoliday({ date, name: name ?? "" })
      : await api.inbox.removeInboxHoliday({ date });
  return respond(args.request, result).redirect(path.to.inboxSettingsHolidays, {
    message: intent === "add" ? "Holiday added" : "Holiday removed"
  });
}

export default function HolidaysRoute() {
  const { holidays } = useLoaderData<typeof loader>();
  return <HolidaysSettings holidays={holidays} />;
}
