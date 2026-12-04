// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useMemo } from "react";
import { LuClipboardList, LuClock, LuShapes, LuStar } from "react-icons/lu";
import { Hyperlink, New, Table } from "~/components";
import { usePermissions } from "~/hooks";
import { path } from "~/utils/path";
import type { ServiceVisitType } from "../../types";
import { useVisitKindLabels, useVisitTypeName } from "./VisitStatus";

/** What the company sells as a visit. */
const VisitTypesTable = memo(({ data }: { data: ServiceVisitType[] }) => {
  const { t } = useLingui();
  const permissions = usePermissions();
  const kinds = useVisitKindLabels();
  const typeName = useVisitTypeName();

  const columns = useMemo<ColumnDef<ServiceVisitType>[]>(
    () => [
      {
        accessorKey: "name",
        header: t({ message: "Type", context: "visit" }),
        cell: ({ row }) => (
          <Hyperlink to={path.to.serviceVisitType(row.original.id)}>
            {typeName(row.original)}
          </Hyperlink>
        ),
        meta: { icon: <LuClipboardList />, mobile: "P1" }
      },
      {
        accessorKey: "kind",
        header: t({ message: "Rules of", context: "visit" }),
        cell: ({ row }) => kinds[row.original.kind],
        meta: { icon: <LuShapes />, mobile: "P3" }
      },
      {
        accessorKey: "durationMinutes",
        header: t({ message: "Takes", context: "visit" }),
        cell: ({ row }) =>
          row.original.wholeDay
            ? t({ message: "Whole day", context: "visit" })
            : `${row.original.durationMinutes} min`,
        meta: { icon: <LuClock />, mobile: "P3" }
      },
      {
        accessorKey: "active",
        header: t({ message: "In use", context: "visit" }),
        cell: ({ row }) =>
          row.original.active
            ? t({ message: "Yes", context: "visit" })
            : t({ message: "No", context: "visit" }),
        meta: { icon: <LuStar />, mobile: "P2" }
      }
    ],
    [kinds, t, typeName]
  );

  return (
    <Table<ServiceVisitType>
      count={data.length}
      columns={columns}
      data={data}
      primaryAction={
        permissions.has({ "service.visitTypes": "Edit" }) && (
          <New
            label={t({ message: "Visit type", context: "visit" })}
            to={path.to.newServiceVisitType}
          />
        )
      }
      title={t({ message: "Visit types", context: "visit" })}
      withSearch={false}
      withPagination={false}
    />
  );
});
VisitTypesTable.displayName = "VisitTypesTable";

export default VisitTypesTable;
