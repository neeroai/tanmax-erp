// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useMemo } from "react";
import { LuContainer, LuPhone, LuStar, LuUser, LuUsers } from "react-icons/lu";
import {
  EmployeeAvatar,
  Hyperlink,
  New,
  SupplierAvatar,
  Table
} from "~/components";
import { usePermissions } from "~/hooks";
import type { Crew } from "~/modules/service/types";
import { path } from "~/utils/path";

type CrewsTableProps = {
  data: Crew[];
  members: { crewId: string; userId: string }[];
};

/** Who goes to the customer's site: a group of employees or a contractor. */
const CrewsTable = memo(({ data, members }: CrewsTableProps) => {
  const { t } = useLingui();
  const permissions = usePermissions();

  const columns = useMemo<ColumnDef<Crew>[]>(
    () => [
      {
        accessorKey: "name",
        header: t({ message: "Crew", context: "visit" }),
        cell: ({ row }) => (
          <Hyperlink to={path.to.crew(row.original.id)}>
            {row.original.name}
          </Hyperlink>
        ),
        meta: { icon: <LuUsers />, mobile: "P1" }
      },
      {
        id: "members",
        header: t({ message: "Who is in it", context: "visit" }),
        enableSorting: false,
        cell: ({ row }) => {
          const people = members.filter(
            (member) => member.crewId === row.original.id
          );
          return people.length === 0 ? (
            "—"
          ) : (
            <span className="flex flex-wrap gap-2">
              {people.map((member) => (
                <EmployeeAvatar
                  key={member.userId}
                  employeeId={member.userId}
                  size="xs"
                />
              ))}
            </span>
          );
        },
        meta: { icon: <LuUser />, mobile: "P3" }
      },
      {
        accessorKey: "supplierId",
        header: t({ message: "Contractor", context: "visit" }),
        cell: ({ row }) =>
          row.original.supplierId ? (
            <SupplierAvatar supplierId={row.original.supplierId} />
          ) : (
            "—"
          ),
        meta: { icon: <LuContainer /> }
      },
      {
        accessorKey: "phone",
        header: t({ message: "Phone", context: "visit" }),
        cell: ({ row }) => row.original.phone ?? "—",
        meta: { icon: <LuPhone />, mobile: "P3" }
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
    [members, t]
  );

  return (
    <Table<Crew>
      count={data.length}
      columns={columns}
      data={data}
      primaryAction={
        permissions.has({ "resources.crews": "Edit" }) && (
          <New
            label={t({ message: "Crew", context: "visit" })}
            to={path.to.newCrew}
          />
        )
      }
      title={t({ message: "Crews", context: "visit" })}
      withSearch={false}
      withPagination={false}
    />
  );
});
CrewsTable.displayName = "CrewsTable";

export default CrewsTable;
