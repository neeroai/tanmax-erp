// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only (sibling: GroupsTable).

import {
  Badge,
  DropdownMenuIcon,
  MENU_ITEM_SHORTCUTS,
  MenuItem
} from "@carbon/react";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useCallback, useMemo } from "react";
import { LuBookMarked, LuPencil, LuShield, LuTrash } from "react-icons/lu";
import { useNavigate } from "react-router";
import { Hyperlink, New, Table } from "~/components";
import type { InfiniteOptions } from "~/components/Table";
import { usePermissions, useUrlParams } from "~/hooks";
import { path } from "~/utils/path";

type EmployeeTypeRow = {
  id: string;
  name: string;
  protected: boolean;
  systemType: string | null;
};

type EmployeeTypesTableProps = {
  data: EmployeeTypeRow[];
  count: number;
  infinite?: InfiniteOptions;
};

const EmployeeTypesTable = memo(
  ({ data, count, infinite }: EmployeeTypesTableProps) => {
    const { t } = useLingui();
    const navigate = useNavigate();
    const permissions = usePermissions();
    const [params] = useUrlParams();

    const columns = useMemo<ColumnDef<EmployeeTypeRow>[]>(
      () => [
        {
          accessorKey: "name",
          header: t`Employee Type`,
          cell: ({ row }) => (
            <Hyperlink to={path.to.employeeType(row.original.id)}>
              {row.original.name}
            </Hyperlink>
          ),
          meta: { mobile: "P1", icon: <LuBookMarked /> }
        },
        {
          id: "systemType",
          header: t`Access`,
          cell: ({ row }) =>
            row.original.systemType === "Admin" ? (
              <Badge variant="secondary">
                <Trans>Every permission</Trans>
              </Badge>
            ) : (
              <span className="text-muted-foreground">
                <Trans>By module</Trans>
              </span>
            ),
          meta: { mobile: "P2", icon: <LuShield /> }
        }
      ],
      [t]
    );

    const renderContextMenu = useCallback(
      (row: EmployeeTypeRow) => (
        <>
          <MenuItem
            shortcut={MENU_ITEM_SHORTCUTS.edit}
            disabled={!permissions.has({ "users.employeeTypes": "Edit" })}
            onClick={() => navigate(path.to.employeeType(row.id))}
          >
            <DropdownMenuIcon icon={<LuPencil />} />
            <Trans>Edit Employee Type</Trans>
          </MenuItem>
          <MenuItem
            shortcut={MENU_ITEM_SHORTCUTS.delete}
            destructive
            disabled={
              row.protected ||
              row.systemType !== null ||
              !permissions.has({ "users.employeeTypes": "Full" })
            }
            onClick={() => navigate(path.to.deleteEmployeeType(row.id))}
          >
            <DropdownMenuIcon icon={<LuTrash />} />
            <Trans>Delete Employee Type</Trans>
          </MenuItem>
        </>
      ),
      [navigate, permissions]
    );

    return (
      <Table<EmployeeTypeRow>
        data={data}
        count={count}
        infinite={infinite}
        columns={columns}
        primaryAction={
          permissions.has({ "users.employeeTypes": "Create" }) && (
            <New label={t`Employee Type`} to={`new?${params.toString()}`} />
          )
        }
        renderContextMenu={renderContextMenu}
        title={t`Employee Types`}
      />
    );
  }
);

EmployeeTypesTable.displayName = "EmployeeTypesTable";
export default EmployeeTypesTable;
