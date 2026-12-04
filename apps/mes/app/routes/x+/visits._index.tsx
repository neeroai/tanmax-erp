// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { getCompanyTimeZone } from "@carbon/database";
import { Card, CardContent, CardHeader, CardTitle } from "@carbon/react";
import { datetime, redirect, serviceVisitOrderLabel } from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { LoaderFunctionArgs } from "react-router";
import { Link, useLoaderData } from "react-router";
import { DateTime } from "~/components";
import { MesAppBar, MesQueueHeader } from "~/components/MesAppBar";
import { MesEmptyState } from "~/components/MesEmptyState";
import {
  useVisitSlots,
  useVisitTypeName,
  VisitStatus
} from "~/components/Visit";
import { getCrewIdsOf, getRoute } from "~/services/visits.service";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";
import { siteLine } from "~/utils/visit-location";

export const handle: Handle = { realtime: ["serviceVisit"] };

export async function loader({ request }: LoaderFunctionArgs) {
  const { client, companyId } = await authorize(request, {});
  const today = datetime.today(await getCompanyTimeZone(client, companyId));
  const crews = await getCrewIdsOf(client, companyId);
  const route = crews.data
    ? await getRoute(client, companyId, crews.data)
    : null;
  const failed = crews.error ?? route?.error;
  if (failed) {
    throw redirect(
      path.to.service,
      await flash(request, error(failed, "Failed to load the route"))
    );
  }
  return {
    today: today.toString(),
    hasCrew: (crews.data ?? []).length > 0,
    visits: route?.data ?? []
  };
}

type RouteVisit = Awaited<ReturnType<typeof loader>>["visits"][number];

function VisitCard({ visit }: { visit: RouteVisit }) {
  const slots = useVisitSlots();
  const typeName = useVisitTypeName();
  const site = siteLine(visit.location);
  const siteName = visit.location?.name?.trim();
  return (
    <Link to={path.to.visit(visit.id)} className="block h-full">
      <Card className="flex h-full cursor-pointer flex-col p-0">
        <CardHeader className="pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <VisitStatus status={visit.status} />
            <span className="text-sm">{slots[visit.slot]}</span>
          </div>
          <CardTitle className="break-words text-base">
            {visit.customer?.name}
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-1 flex-col gap-1 text-sm">
          <span>
            {[typeName(visit.type), serviceVisitOrderLabel(visit.salesOrder)]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {siteName && siteName !== site ? <span>{siteName}</span> : null}
          <span className="break-words text-muted-foreground">
            {site || "—"}
          </span>
        </CardContent>
      </Card>
    </Link>
  );
}

export default function MyRoute() {
  const { t } = useLingui();
  const { visits, today, hasCrew } = useLoaderData<typeof loader>();
  const title = t({ message: "My route", context: "visit" });
  const days = [...new Set(visits.map((visit) => visit.visitDate))];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MesAppBar title={title} />
      <MesQueueHeader title={title} />
      <main className="min-h-0 w-full flex-1 overflow-y-auto p-4">
        {visits.length === 0 ? (
          <MesEmptyState
            className="h-full w-full flex-1"
            title={
              hasCrew
                ? t({ message: "No visits in the next days", context: "visit" })
                : t({
                    message:
                      "You are not in any crew. Ask the office to add you",
                    context: "visit"
                  })
            }
          />
        ) : (
          <div className="flex flex-col gap-6">
            {days.map((day) => (
              <section key={day} className="flex flex-col gap-3">
                <h2 className="text-base font-semibold">
                  {day === today ? (
                    t({ message: "Today", context: "visit" })
                  ) : (
                    <DateTime value={day} variant="date" />
                  )}
                  {day < today ? (
                    <span className="ml-2 text-sm font-normal text-destructive">
                      {t({ message: "Behind", context: "visit" })}
                    </span>
                  ) : null}
                </h2>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,300px),1fr))] gap-4">
                  {visits
                    .filter((visit) => visit.visitDate === day)
                    .map((visit) => (
                      <VisitCard key={visit.id} visit={visit} />
                    ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
