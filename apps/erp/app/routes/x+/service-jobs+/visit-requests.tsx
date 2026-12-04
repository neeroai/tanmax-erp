// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { error } from "@carbon/auth";
import { authorize } from "@carbon/auth/auth.server";
import { flash } from "@carbon/auth/session.server";
import { VStack } from "@carbon/react";
import { redirect } from "@carbon/utils";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { useMemo } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { Hyperlink, Table } from "~/components";
import { useDateFormatter } from "~/hooks";
import type { getCustomerVisitRequests } from "~/modules/service/service.server";
import type { Handle } from "~/utils/handle";
import { path } from "~/utils/path";

type RequestRow = NonNullable<
  Awaited<ReturnType<typeof getCustomerVisitRequests>>["data"]
>["rows"][number];

export const handle: Handle = {
  breadcrumb: msg`Requests`,
  to: path.to.customerVisitRequests
};

export async function loader({ request }: LoaderFunctionArgs) {
  const { api } = await authorize(request, { "service.visits": "View" });
  const after = new URL(request.url).searchParams.get("after");
  const page = await api.service.getCustomerVisitRequests({ after });
  if (page.error) {
    if (after)
      return {
        requests: [] as RequestRow[],
        count: 0,
        nextCursor: null,
        listError: page.error.message
      };
    throw redirect(
      path.to.serviceVisits,
      await flash(request, error(page.error, "Failed to load requests"))
    );
  }
  return {
    requests: page.data.rows,
    count: page.data.count ?? 0,
    nextCursor: page.data.nextCursor
  };
}

export default function CustomerVisitRequestsRoute() {
  const { requests, count, nextCursor } = useLoaderData<typeof loader>();
  const { t } = useLingui();
  const { formatDate } = useDateFormatter();
  const columns = useMemo<ColumnDef<RequestRow>[]>(() => {
    const statuses: Record<string, string> = {
      submitted: t`Submitted`,
      under_review: t`Under review`,
      accepted: t`Accepted`,
      converted: t`Converted`,
      rejected: t`Rejected`,
      withdrawn: t`Withdrawn`,
      expired: t`Expired`
    };
    return [
      {
        accessorKey: "createdAt",
        enableSorting: false,
        header: t`Date`,
        cell: ({ row }) => (
          <Hyperlink to={path.to.customerVisitRequest(row.original.id)}>
            {formatDate(row.original.createdAt)}
          </Hyperlink>
        ),
        meta: { mobile: "P1" }
      },
      {
        accessorKey: "customerName",
        enableSorting: false,
        header: t`Customer`,
        meta: { mobile: "P2" }
      },
      {
        accessorKey: "visitTypeName",
        enableSorting: false,
        header: t`Type`,
        meta: { mobile: "P3" }
      },
      {
        accessorKey: "description",
        enableSorting: false,
        header: t`Description`,
        meta: { mobile: "P3" }
      },
      {
        accessorKey: "status",
        enableSorting: false,
        header: t`Status`,
        cell: ({ row }) => statuses[row.original.status] ?? row.original.status,
        meta: { mobile: "P2", mobilePill: true }
      }
    ];
  }, [formatDate, t]);
  return (
    <VStack spacing={0} className="h-full">
      <Table<RequestRow>
        title={t`Requests`}
        columns={columns}
        data={requests}
        count={count}
        infinite={{ dataKey: "requests", nextCursor }}
        withSearch={false}
        withSavedView={false}
      />
    </VStack>
  );
}
