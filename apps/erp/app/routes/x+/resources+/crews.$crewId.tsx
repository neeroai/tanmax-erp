// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { useRouteDialog } from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import CrewForm from "~/modules/resources/ui/Crews/CrewForm";
import { crewValidator } from "~/modules/service/service.visits";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "resources.crews": "View" });
  const roster = await api.service.getCrewRoster({});
  if (roster.error) throw new Error(roster.error.message);
  const crew = roster.data.crews.find((row) => row.id === params.crewId);
  if (!crew) throw new Response("Not found", { status: 404 });
  return { crew, groups: roster.data.groups };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(crewValidator).request(args, {
    params: ["crewId"]
  });
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request, { "resources.crews": "Edit" });
  const result = await api.service.upsertCrew({
    ...input.data,
    id: input.params.crewId
  });
  return respond(args.request, result).redirect(path.to.crews, {
    message: "Crew updated"
  });
}

export default function CrewRoute() {
  const { crew, groups } = useLoaderData<typeof loader>();
  const dialog = useRouteDialog();
  return (
    <CrewForm
      key={crew.id}
      initialValues={{
        id: crew.id,
        name: crew.name,
        groupId: crew.groupId ?? undefined,
        supplierId: crew.supplierId ?? undefined,
        phone: crew.phone ?? undefined,
        active: crew.active
      }}
      groups={groups}
      open={dialog.open}
      onClose={dialog.close}
    />
  );
}
