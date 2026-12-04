// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import {
  HStack,
  IconButton,
  MENU_ITEM_SHORTCUTS,
  MenuIcon,
  MenuItem
} from "@carbon/react";
import { formatDate } from "@carbon/utils";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import { memo, useCallback, useMemo } from "react";
import {
  LuCalendar,
  LuClipboard,
  LuLink,
  LuPencil,
  LuSquareUser,
  LuTrash
} from "react-icons/lu";
import { useNavigate } from "react-router";
import { Hyperlink, New, Table } from "~/components";
import type { InfiniteOptions } from "~/components/Table";
import { usePermissions, useUrlParams } from "~/hooks";
import { useCustomers } from "~/stores";
import { path } from "~/utils/path";
import { copyToClipboard } from "~/utils/string";

type Portal = Database["public"]["Tables"]["externalLink"]["Row"];
type Props = {
  appUrl: string;
  data: Portal[];
  count: number;
  infinite: InfiniteOptions;
};

const CustomerPortalsTable = memo(
  ({ appUrl, data, count, infinite }: Props) => {
    const { t } = useLingui();
    const navigate = useNavigate();
    const [params] = useUrlParams();
    const permissions = usePermissions();
    const [customers] = useCustomers();
    const columns = useMemo<ColumnDef<Portal>[]>(
      () => [
        {
          accessorKey: "customerId",
          header: t`Customer`,
          cell: ({ row }) => {
            const id = row.original.customerId;
            const name =
              customers.find((customer) => customer.id === id)?.name ??
              t`Unknown Customer`;
            return id ? (
              <Hyperlink to={path.to.customer(id)}>{name}</Hyperlink>
            ) : (
              name
            );
          },
          meta: { mobile: "P1", icon: <LuSquareUser /> }
        },
        {
          id: "link",
          header: t`Link`,
          cell: ({ row }) => {
            const url = `${appUrl.replace(/\/$/, "")}${path.to.externalCustomer(row.original.id)}`;
            return (
              <HStack>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate"
                >
                  {url}
                </a>
                <IconButton
                  aria-label={t`Copy portal link`}
                  icon={<LuClipboard />}
                  variant="ghost"
                  onClick={() => copyToClipboard(url)}
                />
              </HStack>
            );
          },
          meta: { icon: <LuLink /> }
        },
        {
          accessorKey: "expiresAt",
          header: t`Expires`,
          cell: ({ row }) =>
            row.original.expiresAt
              ? formatDate(row.original.expiresAt)
              : t`Never`,
          meta: { icon: <LuCalendar /> }
        },
        {
          accessorKey: "createdAt",
          header: t`Created`,
          cell: ({ row }) => formatDate(row.original.createdAt),
          meta: { icon: <LuCalendar /> }
        }
      ],
      [appUrl, customers, t]
    );

    const renderContextMenu = useCallback(
      (row: Portal) => (
        <>
          {permissions.has({ "sales.portals": "Edit" }) && (
            <MenuItem
              shortcut={MENU_ITEM_SHORTCUTS.edit}
              onClick={() =>
                navigate(
                  `${path.to.customerPortal(row.id)}?${params.toString()}`
                )
              }
            >
              <MenuIcon icon={<LuPencil />} />
              <Trans>Edit Customer Portal</Trans>
            </MenuItem>
          )}
          {permissions.has({ "sales.portals": "Full" }) && (
            <MenuItem
              shortcut={MENU_ITEM_SHORTCUTS.delete}
              destructive
              onClick={() =>
                navigate(
                  `${path.to.deleteCustomerPortal(row.id)}?${params.toString()}`
                )
              }
            >
              <MenuIcon icon={<LuTrash />} />
              <Trans>Delete Customer Portal</Trans>
            </MenuItem>
          )}
        </>
      ),
      [navigate, params, permissions]
    );

    return (
      <Table<Portal>
        data={data}
        count={count}
        infinite={infinite}
        columns={columns}
        title={t`Customer Portals`}
        primaryAction={
          permissions.has({ "sales.portals": "Create" }) ? (
            <New
              label={t`Customer Portal`}
              to={`${path.to.newCustomerPortal}?${params.toString()}`}
            />
          ) : undefined
        }
        renderContextMenu={renderContextMenu}
      />
    );
  }
);
CustomerPortalsTable.displayName = "CustomerPortalsTable";
export default CustomerPortalsTable;
