// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { respond } from "@carbon/api/carbon.server";
import { authorize } from "@carbon/auth/auth.server";
import { validator } from "@carbon/form";
import { useRouteDialog } from "@carbon/react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { visitTypeValidator } from "~/modules/service/service.visits";
import VisitTypeForm from "~/modules/service/ui/Visits/VisitTypeForm";
import { path } from "~/utils/path";

export async function loader({ request }: LoaderFunctionArgs) {
  await authorize(request, { "service.visitTypes": "Edit" });
  return null;
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(visitTypeValidator).request(args);
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request, {
    "service.visitTypes": "Edit"
  });
  const result = await api.service.upsertServiceVisitType({
    ...input.data,
    id: undefined
  });
  return respond(args.request, result).redirect(path.to.serviceVisitTypes, {
    message: "Visit type created"
  });
}

export default function NewVisitTypeRoute() {
  const dialog = useRouteDialog();
  return (
    <VisitTypeForm
      initialValues={{
        name: "",
        kind: "Service",
        durationMinutes: 120,
        sortOrder: 0,
        wholeDay: false,
        active: true
      }}
      open={dialog.open}
      onClose={dialog.close}
    />
  );
}
