// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { flash } from "@carbon/auth/session.server";
import { getCompanyTimeZone } from "@carbon/database";
import { validator } from "@carbon/form";
import { datetime, redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import { isApprovalRequired } from "@tanmax/plataforma/approvals.server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { NewRecordPage } from "~/components/NewRecordPage";
import {
  nextVisitDay,
  serviceVisitValidator,
  visitFailure,
  visitSlots,
  type VisitSlot
} from "~/modules/service/service.visits";
import VisitForm from "~/modules/service/ui/Visits/VisitForm";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: msg({ message: "Visits", context: "visit" }),
  to: path.to.serviceVisits
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api, client, companyId } = await authorize(request, {
    "service.visits": "Create"
  });
  const params = new URL(request.url).searchParams;
  const [types, crews, needsAuthorization, timeZone] = await Promise.all([
    api.service.getServiceVisitTypes({}),
    api.service.getCrews({}),
    // The write checks as the system after this same create gate. Reading the
    // rule as the caller can look like no rule when Settings RLS hides it.
    isApprovalRequired(getCarbonServiceRole(), "serviceVisit", companyId),
    getCompanyTimeZone(client, companyId)
  ]);
  const failed = types.error ?? crews.error;
  if (failed) {
    throw redirect(
      path.to.serviceVisits,
      await flash(request, error(failed, "Failed to load the form"))
    );
  }
  const kind = params.get("kind");
  const slot = params.get("slot");
  return {
    types: types.data ?? [],
    crews: crews.data ?? [],
    needsAuthorization,
    initialValues: {
      visitTypeId:
        types.data?.find((type) => type.active && type.kind === kind)?.id ?? "",
      customerId: params.get("customerId") ?? "",
      customerLocationId: params.get("customerLocationId") ?? "",
      customerContactId: params.get("customerContactId") ?? undefined,
      salesOrderId: params.get("salesOrderId") ?? undefined,
      crewId: params.get("crewId") ?? undefined,
      visitDate:
        params.get("date") ?? nextVisitDay(datetime.today(timeZone).toString()),
      slot: (visitSlots as readonly string[]).includes(slot ?? "")
        ? (slot as VisitSlot)
        : ("Morning" as const)
    }
  };
}

export async function action(args: ActionFunctionArgs) {
  const input = await validator(serviceVisitValidator).request(args);
  if ("invalid" in input) return input.invalid;
  const { api } = await authorize(args.request, { "service.visits": "Create" });
  const result = await api.service.createServiceVisit(input.data);
  if (result.error) return visitFailure(result.error.message);
  throw redirect(path.to.serviceVisit(result.data.id));
}

export default function NewServiceVisitRoute() {
  const { types, crews, needsAuthorization, initialValues } =
    useLoaderData<typeof loader>();

  return (
    <NewRecordPage>
      <VisitForm
        initialValues={initialValues}
        types={types}
        crews={crews}
        needsAuthorization={needsAuthorization}
      />
    </NewRecordPage>
  );
}
