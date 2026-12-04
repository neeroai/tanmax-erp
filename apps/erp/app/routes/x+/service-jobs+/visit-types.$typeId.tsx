// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { useRouteDialog } from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { visitTypeValidator } from "~/modules/service/service.visits";
import VisitTypeForm from "~/modules/service/ui/Visits/VisitTypeForm";
import { path } from "~/utils/path";

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visitTypes": "View" });
  const types = await api.service.getVisitTypesForSettings({});
  if (types.error) throw new Error(types.error.message);
  const type = types.data?.find((row) => row.id === params.typeId);
  if (!type) throw new Response("Not found", { status: 404 });
  return { type };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(visitTypeValidator).request(args, {
    params: ["typeId"]
  });
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request, {
    "service.visitTypes": "Edit"
  });
  const result = await api.service.upsertServiceVisitType({
    ...input.data,
    id: input.params.typeId
  });
  return respond(args.request, result).redirect(path.to.serviceVisitTypes, {
    message: "Visit type updated"
  });
}

export default function VisitTypeRoute() {
  const { type } = useLoaderData<typeof loader>();
  const dialog = useRouteDialog();
  return (
    <VisitTypeForm
      key={type.id}
      initialValues={type}
      open={dialog.open}
      onClose={dialog.close}
    />
  );
}
