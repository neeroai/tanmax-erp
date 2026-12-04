// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { storage } from "@carbon/files";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { getVisitNeighbors } from "~/modules/service/service.service";
import { completionPolicyValidator } from "~/modules/service/service.visits";
import { splitVisitEvidence } from "~/modules/service/ui/Visits/visit-evidence";
import VisitPage from "~/modules/service/ui/Visits/VisitPage";
import { detailBreadcrumb, type Handle } from "~/utils/handle";
import { getPrivateUrl, path } from "~/utils/path";

export const handle: Handle = {
  breadcrumb: detailBreadcrumb(
    {
      breadcrumb: msg({ message: "Visits", context: "visit" }),
      to: path.to.serviceVisits
    },
    (data) => data?.visit?.customer?.name
  ),
  realtime: [
    { table: "serviceVisit", column: "id", param: "visitId" },
    { table: "serviceVisitPiece", column: "serviceVisitId", param: "visitId" },
    { table: "serviceVisitEvent", column: "serviceVisitId", param: "visitId" }
  ]
};

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { api, client, companyId, userId } = await authorize(request, {
    "service.visits": "View"
  });
  const { visitId } = params;
  if (!visitId) throw new Response("Not found", { status: 404 });

  const folder = `${companyId}/service-visit/${visitId}`;
  const [visit, crews, members, files, before, after, general, marks] =
    await Promise.all([
      api.service.getServiceVisit({ serviceVisitId: visitId }),
      api.service.getCrews({}),
      api.service.getCrewMembers({}),
      storage(client).company(companyId).list(folder),
      storage(client).company(companyId).list(`${folder}/evidence/before`),
      storage(client).company(companyId).list(`${folder}/evidence/after`),
      storage(client).company(companyId).list(`${folder}/evidence/general`),
      client
        .from("serviceVisitChecklistMark")
        .select("position, checked")
        .eq("companyId", companyId)
        .eq("serviceVisitId", visitId)
    ]);
  const failed =
    visit.error ??
    crews.error ??
    members.error ??
    files.error ??
    before.error ??
    after.error ??
    general.error ??
    marks.error;
  if (failed) {
    throw redirect(
      path.to.serviceVisits,
      await flash(request, error(failed, "Failed to load the visit"))
    );
  }
  const data = visit.data!;
  const schedulingOptions = data.legacyBooking
    ? await api.service.getCustomerVisitRequestOptions({})
    : null;
  const neighbors = await getVisitNeighbors(
    client,
    companyId,
    visitId,
    data.visit.rescheduledFromId
  );
  if (neighbors.error) {
    throw redirect(
      path.to.serviceVisits,
      await flash(
        request,
        error(neighbors.error, "Failed to load the visit history")
      )
    );
  }
  const crew = (members.data ?? []).filter(
    (member) => member.crewId === data.visit.crewId
  );
  const { photos, documents } = splitVisitEvidence(files.data ?? []);
  const parsedPolicy = completionPolicyValidator.safeParse(
    data.visit.completionPolicy
  );
  if (!parsedPolicy.success)
    throw new Error("Invalid visit completion requirements");
  const completionPolicy = parsedPolicy.data;
  const imageUrls = (
    items: NonNullable<typeof before.data>,
    category: string
  ) =>
    items
      .filter(
        (file) =>
          file.id !== null &&
          typeof file.metadata?.mimetype === "string" &&
          file.metadata.mimetype.toLowerCase().startsWith("image/")
      )
      .map((file) =>
        getPrivateUrl(`${folder}/evidence/${category}/${file.name}`)
      );

  return {
    ...data,
    cancellationCommandKey: crypto.randomUUID(),
    rescheduleCommandKey: crypto.randomUUID(),
    rescheduleOptions: schedulingOptions?.data ?? null,
    neighbors: neighbors.data!,
    crews: crews.data ?? [],
    inCrew: crew.some((member) => member.userId === userId),
    officeReports: crew.length === 0,
    signatureUrl: data.visit.signaturePath
      ? getPrivateUrl(data.visit.signaturePath)
      : null,
    completionPolicy,
    checklistMarks: marks.data ?? [],
    categorizedPhotos: {
      before: imageUrls(before.data ?? [], "before"),
      after: imageUrls(after.data ?? [], "after"),
      general: imageUrls(general.data ?? [], "general")
    },
    photoUrls: photos.map((file) =>
      getPrivateUrl(`${companyId}/service-visit/${visitId}/${file.name}`)
    ),
    documents: documents.map((file) => ({
      name: file.name,
      url: getPrivateUrl(`${companyId}/service-visit/${visitId}/${file.name}`)
    }))
  };
}

export default function ServiceVisitRoute() {
  const props = useLoaderData<typeof loader>();
  return <VisitPage key={props.visit.id} {...props} />;
}
