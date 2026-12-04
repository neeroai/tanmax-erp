// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Button,
  DropdownMenuContent,
  DropdownMenuIcon,
  DropdownMenuItem,
  HStack,
  MENU_ITEM_SHORTCUTS,
  MenuIcon,
  MenuItem,
  useViewport
} from "@carbon/react";
import {
  DEFAULT_CURRENCY_DECIMALS,
  formatMoney,
  formatQuantity
} from "@carbon/utils";
import { useLingui } from "@lingui/react/macro";
import type { ColumnDef, RowSelectionState } from "@tanstack/react-table";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LuBookMarked,
  LuBox,
  LuCircleX,
  LuColumns3,
  LuTable,
  LuDollarSign,
  LuCopy,
  LuFile,
  LuFolder,
  LuTriangleAlert,
  LuRuler,
  LuCalendar,
  LuMap,
  LuPencil,
  LuQrCode,
  LuSquareUser,
  LuStar,
  LuUser
} from "react-icons/lu";
import { Link, useNavigate, useSearchParams } from "react-router";
import {
  DateTime,
  EmployeeAvatar,
  Hyperlink,
  ItemThumbnail,
  RevisionSuffix,
  Table
} from "~/components";
import { Enumerable } from "~/components/Enumerable";
import { useLineItemRows } from "~/components/LineItemRows";
import { NewAction } from "~/components/New";
import type { InfiniteOptions } from "~/components/Table";
import { usePermissions } from "~/hooks";
import { useCustomColumns } from "~/hooks/useCustomColumns";
import { useCustomers, usePeople } from "~/stores";
import { path } from "~/utils/path";
import { type QuoteListAggregate, quoteTabs } from "../../quotes.tanmax";
import { isDiscardable } from "../../quotes.tanmax.descarte";
import { isQuoteLocked, quoteStatusType } from "../../sales.models";
import type { QuotationListItem } from "../../types";
import DiscardRequestDialog, {
  useCanRequestDiscard
} from "./DiscardRequestDialog";
import QuoteAssignModal from "./QuoteAssignModal";
import QuoteClose from "./QuoteClose";
import QuoteCopyModal from "./QuoteCopyModal";
import QuoteDaysLeft from "./QuoteDaysLeft";
import QuotesBoard from "./QuotesBoard";
import QuoteStatus from "./QuoteStatus";

type QuoteListRow = QuotationListItem & { tmx?: QuoteListAggregate };

type QuotesTableProps = {
  data: QuotationListItem[];
  count: number;
  infinite: InfiniteOptions;
  summary?: {
    tabCounts: Record<string, number>;
    attention: number;
    waiting: number;
    queueTotal: number;
  };
  /** Tanmax v1: SAE quotes are followed here and changed in SAE. */
  readOnly?: boolean;
};

const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

const QuotesTable = memo(
  ({ data, count, infinite, summary, readOnly = false }: QuotesTableProps) => {
    const { t } = useLingui();
    const permissions = usePermissions();
    const navigate = useNavigate();

    const { isPhone } = useViewport();
    const [searchParams] = useSearchParams();
    const estado = searchParams.get("estado") ?? "todas";
    const vista =
      !isPhone && searchParams.get("vista") === "board" ? "board" : "tabla";
    // The quotes a discard request is being written for (row menu or bulk bar).
    const [discarding, setDiscarding] = useState<string[]>([]);
    const [copying, setCopying] = useState<string | null>(null);
    const [assigning, setAssigning] = useState<string[]>([]);
    const canEdit = usePermissions().has({ "sales.quotes": "Edit" });
    const canDiscard = useCanRequestDiscard();
    const canCreate = usePermissions().has({ "sales.quotes": "Create" });
    const [selection, setSelection] = useState<RowSelectionState>({});

    const [customers] = useCustomers();
    const [people] = usePeople();

    const customColumns = useCustomColumns<QuoteListRow>("quote");
    const columns = useMemo<ColumnDef<QuoteListRow>[]>(() => {
      const employeeOptions = people.map((employee) => ({
        value: employee.id,
        label: employee.name
      }));

      const defaultColumns: ColumnDef<QuoteListRow>[] = [
        {
          id: "proyecto",
          size: 160,
          header: t({ message: "Project", context: "quote" }),
          enableSorting: false,
          cell: ({ row }) => {
            const proyecto = (
              row.original.customFields as Record<string, unknown> | null
            )?.proyecto as string | undefined;
            return (
              <Hyperlink to={path.to.quoteDetails(row.original.id!)}>
                {/* Capped width: the table holds each column at its widest cell. */}
                <div className="flex max-w-[190px] flex-col items-start">
                  <span className="flex max-w-full items-start gap-1 font-bold">
                    {row.original.status === "Draft" ? (
                      <LuTriangleAlert
                        className="mt-0.5 size-4 shrink-0 text-amber-500"
                        role="img"
                        aria-label={t({
                          message: "Needs attention",
                          context: "quote"
                        })}
                        title={t({
                          message: "Needs attention",
                          context: "quote"
                        })}
                      />
                    ) : null}
                    <span
                      className="min-w-0 truncate max-sm:line-clamp-2 max-sm:!whitespace-normal"
                      title={proyecto || undefined}
                    >
                      {proyecto ||
                        t({ message: "Without project", context: "quote" })}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground font-normal">
                    {row.original.quoteId}
                    <RevisionSuffix revisionId={row.original.revisionId} />
                  </span>
                </div>
              </Hyperlink>
            );
          },
          meta: {
            icon: <LuFolder />,
            mobile: "P1",
            mobileCell: ({ row }) => (
              <span className="flex items-start gap-1">
                {row.original.status === "Draft" ? (
                  <LuTriangleAlert
                    className="mt-0.5 size-4 shrink-0 text-amber-500"
                    role="img"
                    aria-label={t({
                      message: "Needs attention",
                      context: "quote"
                    })}
                    title={t({ message: "Needs attention", context: "quote" })}
                  />
                ) : null}
                <span className="min-w-0 flex-1 break-words !whitespace-normal">
                  {((
                    row.original.customFields as Record<string, unknown> | null
                  )?.proyecto as string | undefined) ||
                    t({ message: "Without project", context: "quote" })}
                </span>
              </span>
            )
          }
        },
        {
          id: "producto",
          size: 150,
          header: t({ message: "Product", context: "quote" }),
          enableSorting: false,
          cell: ({ row }) => (
            <span
              className="block max-w-[140px] truncate"
              title={row.original.tmx?.producto ?? undefined}
            >
              {row.original.tmx?.producto ?? ""}
            </span>
          ),
          meta: { icon: <LuBox /> }
        },
        {
          id: "m2",
          size: 90,
          header: () => <span className="block text-right">m²</span>,
          enableSorting: false,
          cell: ({ row }) => (
            <span className="block text-right">
              {formatQuantity(row.original.tmx?.m2 ?? 0, "en-US")} m²
            </span>
          ),
          meta: { icon: <LuRuler />, filterHeader: "m²" }
        },
        {
          id: "total",
          size: 120,
          header: () => (
            <span className="block text-right">
              {t({ message: "Total (USD)", context: "quote" })}
            </span>
          ),
          enableSorting: false,
          cell: ({ row }) => (
            <span className="flex items-center justify-end gap-1">
              {row.original.tmx?.incompleto ? (
                <span
                  role="status"
                  className="rounded-full bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive"
                >
                  {t({ message: "Incomplete", context: "quote" })}
                </span>
              ) : null}
              {usd(row.original.tmx?.total ?? 0)}
            </span>
          ),
          meta: {
            icon: <LuDollarSign />,
            filterHeader: t({ message: "Total (USD)", context: "quote" }),
            mobile: "P2"
          }
        },
        {
          id: "cierre",
          header: t({ message: "Expected close", context: "quote" }),
          enableSorting: false,
          cell: ({ row }) => <QuoteClose tmx={row.original.tmx} />,
          meta: { icon: <LuCalendar /> }
        },
        {
          accessorKey: "quoteId",
          header: t({ message: "Quote Number", context: "quote" }),
          cell: ({ row }) => (
            <HStack>
              <ItemThumbnail
                size="md"
                thumbnailPath={row.original.thumbnailPath}
                // @ts-expect-error
                type={row.original.itemType}
              />
              <Hyperlink to={path.to.quoteDetails(row.original.id!)}>
                <div className="flex justify-start items-center gap-0">
                  <span>{row.original.quoteId}</span>
                  <RevisionSuffix revisionId={row.original.revisionId} />
                </div>
              </Hyperlink>
            </HStack>
          ),
          meta: {
            icon: <LuBookMarked />
          }
        },
        {
          id: "customerId",
          size: 160,
          header: t({ message: "Customer", context: "quote" }),
          cell: ({ row }) => {
            const solicitante = (
              row.original.customFields as Record<string, unknown> | null
            )?.solicitante as string | undefined;
            const cliente =
              row.original.tmx?.cliente ??
              customers?.find((c) => c.id === row.original.customerId)?.name ??
              "";
            return (
              <div className="flex max-w-[170px] flex-col">
                {solicitante ? (
                  <span
                    className="truncate text-xs text-muted-foreground"
                    title={solicitante}
                  >
                    {solicitante}
                  </span>
                ) : null}
                <span
                  className="line-clamp-2 !whitespace-normal break-words"
                  title={cliente}
                >
                  {cliente}
                </span>
              </div>
            );
          },
          meta: {
            mobile: "P3",
            mobileCell: ({ row }) => (
              <span>
                {((row.original.customFields as Record<string, unknown> | null)
                  ?.solicitante as string | undefined)
                  ? `${(row.original.customFields as Record<string, unknown>).solicitante} · `
                  : ""}
                {row.original.tmx?.cliente ?? ""}
                <span className="text-xs">
                  {" · "}
                  {formatQuantity(row.original.tmx?.m2 ?? 0, "en-US")} m²
                </span>
              </span>
            ),
            filter: {
              type: "static",
              options: customers?.map((customer) => ({
                value: customer.id,
                label: customer.name
              }))
            },
            icon: <LuSquareUser />
          }
        },

        {
          accessorKey: "status",
          size: 120,
          header: t({ message: "Status", context: "quote" }),
          cell: ({ row }) => (
            <QuoteStatus
              status={
                (row.original.tmx?.estado ?? row.original.status) as Parameters<
                  typeof QuoteStatus
                >[0]["status"]
              }
            />
          ),
          meta: {
            mobile: "P2",
            filter: {
              type: "static",
              options: quoteStatusType.map((status) => ({
                value: status,
                label: <QuoteStatus status={status} />
              }))
            },
            pluralHeader: t`Statuses`,
            icon: <LuStar />
          }
        },
        {
          accessorKey: "customerReference",
          header: t`Customer RFQ`,
          cell: (item) => item.getValue(),
          meta: {
            icon: <LuQrCode />
          }
        },
        {
          accessorKey: "salesPersonId",
          header: t({ message: "Sales Person", context: "quote" }),
          cell: ({ row }) => (
            <EmployeeAvatar employeeId={row.original.salesPersonId} />
          ),
          meta: {
            filter: {
              type: "static",
              options: employeeOptions
            },
            icon: <LuUser />
          }
        },
        {
          accessorKey: "estimatorId",
          header: t`Estimator`,
          cell: ({ row }) => (
            <EmployeeAvatar employeeId={row.original.estimatorId} />
          ),
          meta: {
            filter: {
              type: "static",
              options: employeeOptions
            },
            icon: <LuUser />
          }
        },
        {
          id: "assignee",
          header: t`Assignee`,
          cell: ({ row }) => (
            <EmployeeAvatar employeeId={row.original.assignee} />
          ),
          meta: {
            filter: {
              type: "static",
              options: employeeOptions
            },
            icon: <LuUser />
          }
        },
        {
          accessorKey: "dueDate",
          header: t`Due Date`,
          cell: (item) => (
            <DateTime value={item.getValue<string>()} variant="date" />
          ),
          meta: {
            filter: {
              type: "dateRange"
            },
            icon: <LuCalendar />
          }
        },
        {
          accessorKey: "expirationDate",
          size: 120,
          header: t({ message: "Validity", context: "quote" }),
          cell: (item) => (
            <span className="flex flex-col">
              <DateTime value={item.getValue<string>()} variant="date" />
              <QuoteDaysLeft days={item.row.original.tmx?.quedan} />
            </span>
          ),
          meta: {
            filter: {
              type: "dateRange"
            },
            icon: <LuCalendar />
          }
        },
        {
          accessorKey: "locationName",
          header: t`Location`,
          cell: (item) => <Enumerable value={item.getValue<string>()} />,
          meta: {
            filter: {
              type: "fetcher",
              endpoint: path.to.api.locations,
              transform: (data: { id: string; name: string }[] | null) =>
                data?.map(({ name }) => ({
                  value: name,
                  label: <Enumerable value={name} />
                })) ?? []
            },
            icon: <LuMap />
          }
        },
        {
          id: "createdBy",
          header: t({ message: "Created By", context: "quote" }),
          cell: ({ row }) => (
            <EmployeeAvatar employeeId={row.original.createdBy} />
          ),
          meta: {
            filter: {
              type: "static",
              options: people.map((employee) => ({
                value: employee.id,
                label: employee.name
              }))
            },
            icon: <LuUser />
          }
        },
        {
          accessorKey: "createdAt",
          header: t`Created At`,
          cell: (item) => (
            <DateTime value={item.getValue<string>()} variant="date" />
          ),
          meta: {
            icon: <LuCalendar />
          }
        },
        {
          id: "updatedBy",
          header: t`Updated By`,
          cell: ({ row }) => (
            <EmployeeAvatar employeeId={row.original.updatedBy} />
          ),
          meta: {
            filter: {
              type: "static",
              options: people.map((employee) => ({
                value: employee.id,
                label: employee.name
              }))
            },
            icon: <LuUser />
          }
        },
        {
          accessorKey: "updatedAt",
          header: t`Updated At`,
          cell: (item) => (
            <DateTime value={item.getValue<string>()} variant="date" />
          ),
          meta: {
            icon: <LuCalendar />
          }
        }
      ];

      // Tanmax v1: Carbon columns Tanmax does not use never reach the column picker.
      const unused = new Set([
        "assignee",
        "dueDate",
        "customerReference",
        "estimatorId",
        "locationName"
      ]);
      return [
        ...defaultColumns.filter((column) => {
          const id =
            column.id ??
            ("accessorKey" in column ? String(column.accessorKey) : "");
          return !unused.has(id);
        }),
        ...customColumns
      ];
    }, [customers, people, customColumns, t]);

    const renderContextMenu = useMemo(() => {
      return (row: QuotationListItem) => (
        <>
          <MenuItem
            shortcut={MENU_ITEM_SHORTCUTS.edit}
            onClick={() => navigate(path.to.quoteDetails(row.id!))}
          >
            <MenuIcon icon={<LuPencil />} />
            {t({ message: "Open", context: "quote" })}
          </MenuItem>
          <MenuItem
            onClick={() =>
              window.open(path.to.file.quote(row.id!), "_blank", "noopener")
            }
          >
            <MenuIcon icon={<LuFile />} />
            {t({ message: "PDF preview", context: "quote" })}
          </MenuItem>
          {!readOnly && canCreate && (
            <MenuItem onClick={() => setCopying(row.id!)}>
              <MenuIcon icon={<LuCopy />} />
              {t({ message: "Copy to another customer", context: "quote" })}
            </MenuItem>
          )}
          {!readOnly && canDiscard && isDiscardable(row.status ?? "") && (
            <MenuItem destructive onClick={() => setDiscarding([row.id!])}>
              <MenuIcon icon={<LuCircleX />} />
              {t({ message: "Discard", context: "quote" })}
            </MenuItem>
          )}
        </>
      );
    }, [navigate, readOnly, canDiscard, canCreate, t]);

    // Tanmax v1: the bulk actions; discarding is a request with one reason, decided by the authorizer (Discard Requested → Cancelled).
    const renderActions = useCallback(
      (selectedRows: QuoteListRow[]) => {
        const discardable = selectedRows.filter((row) =>
          isDiscardable(row.status ?? "")
        );
        const eligible = discardable.length;
        const assignable = selectedRows.filter(
          (row) => !isQuoteLocked(row.status)
        );
        const open = assignable.length;
        return (
          <DropdownMenuContent align="end" className="min-w-[200px]">
            {canEdit && (
              <DropdownMenuItem
                disabled={open === 0}
                onClick={() => setAssigning(assignable.map((row) => row.id!))}
              >
                <DropdownMenuIcon icon={<LuUser />} />
                {t({
                  message: `Assign sales person (${open})`,
                  context: "quote"
                })}
              </DropdownMenuItem>
            )}
            {canDiscard && (
              <DropdownMenuItem
                destructive
                disabled={discardable.length === 0}
                onClick={() => setDiscarding(discardable.map((row) => row.id!))}
              >
                <DropdownMenuIcon icon={<LuCircleX />} />
                {t({
                  message: `Discard (${eligible})`,
                  context: "quote"
                })}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        );
      },
      [canDiscard, canEdit, t]
    );

    const clearAssigning = useCallback(() => {
      setAssigning([]);
      setSelection({});
    }, []);

    const lineItemRows = useLineItemRows<QuoteListRow>("quotes");

    const toggleClass = (active: boolean) =>
      `flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-sm ${
        active
          ? "bg-accent font-semibold text-foreground"
          : "text-muted-foreground hover:bg-accent/50"
      }`;
    const toggle = (
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Link to="?" className={toggleClass(vista === "tabla")}>
          <LuTable /> {t({ message: "Table", context: "quote" })}
        </Link>
        <Link to="?vista=board" className={toggleClass(vista === "board")}>
          <LuColumns3 /> {t({ message: "Board", context: "quote" })}
        </Link>
      </div>
    );

    const tabsRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const strip = tabsRef.current;
      const active = strip?.querySelector<HTMLElement>("[data-active]");
      if (strip && active) {
        strip.scrollLeft =
          active.offsetLeft - strip.clientWidth / 2 + active.clientWidth / 2;
      }
    }, [estado, isPhone]);

    const tabsStrip = (
      <div className="flex items-start gap-4 border-b border-border bg-card pb-2">
        <div
          ref={tabsRef}
          className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap md:flex-wrap"
        >
          {quoteTabs.map((tab) => {
            const active = estado === tab.key;
            return (
              <Link
                key={tab.key}
                data-active={active ? "" : undefined}
                to={tab.key === "todas" ? "?" : `?estado=${tab.key}`}
                title={t(tab.label)}
                className={`flex shrink-0 items-center gap-2 rounded-md px-3 py-1.5 text-sm max-md:min-h-11 ${
                  active
                    ? "bg-accent font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-accent/50"
                }`}
              >
                {t(tab.label)}
                <span className="rounded-full bg-muted px-2 text-xs">
                  {summary?.tabCounts[tab.key] ?? 0}
                </span>
              </Link>
            );
          })}
        </div>
        {!isPhone && toggle}
      </div>
    );
    const facts = (
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pr-2 text-sm">
        <Link to="?atencion=1" className="hover:underline">
          <span className="text-lg font-bold">{summary?.attention ?? 0}</span>{" "}
          <span className="text-muted-foreground">
            {summary?.attention === 1
              ? t({ message: "needs attention", context: "quote" })
              : t({ message: "need attention", context: "quote" })}
          </span>
        </Link>
        <Link to="?espera=1" className="hover:underline">
          <span className="text-lg font-bold">{summary?.waiting ?? 0}</span>{" "}
          <span className="text-muted-foreground">
            {t({ message: "waiting +24 h", context: "quote" })}
          </span>
        </Link>
        <span>
          <span className="text-lg font-bold">
            {usd(summary?.queueTotal ?? 0)}
          </span>{" "}
          <span className="text-muted-foreground">
            {t({ message: "in queue · USD", context: "quote" })}
          </span>
        </span>
      </div>
    );

    const createButton =
      !readOnly && permissions.has({ "sales.quotes": "Create" }) ? (
        <NewAction
          label={t({ message: "Create quote", context: "quote" })}
          to={path.to.newQuote}
        >
          <Button asChild variant="primary">
            <Link to={path.to.newQuote}>
              {t({ message: "Create quote", context: "quote" })}
            </Link>
          </Button>
        </NewAction>
      ) : null;

    const saeNote = readOnly ? (
      <p className="px-4 pb-2 text-sm text-muted-foreground md:px-0">
        {t({
          message:
            "SAE quotes, read-only: follow them up here and change them in SAE.",
          context: "quote"
        })}
      </p>
    ) : null;
    // Phones: the dock pill floats over the page end; leave room for it.
    const phonePad =
      "max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]";

    if (vista === "board") {
      return (
        <div className="flex h-full w-full flex-col px-4 md:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 py-6">
            <h1 className="text-2xl font-bold">
              {readOnly
                ? t({ message: "SAE Quotes", context: "quote" })
                : t`Quotes`}
            </h1>
            <div className="flex items-center gap-4">
              {facts}
              {createButton}
            </div>
          </div>
          {saeNote}
          <div className="flex items-center pb-3">{toggle}</div>
          <QuotesBoard rows={data as QuoteListRow[]} />
        </div>
      );
    }

    return (
      <div className={`flex h-full w-full flex-col ${phonePad}`}>
        {isPhone && (
          <div className="px-4">
            {facts}
            {saeNote}
            {tabsStrip}
          </div>
        )}
        <div className="min-h-0 flex-1">
          <Table<QuoteListRow>
            belowTitle={
              isPhone ? undefined : (
                <>
                  {saeNote}
                  {tabsStrip}
                </>
              )
            }
            searchPlaceholder={t`Search`}
            getRowLabel={(row) => row.quoteId ?? undefined}
            count={count}
            infinite={infinite}
            columns={columns}
            data={data as QuoteListRow[]}
            {...lineItemRows}
            defaultColumnPinning={{
              left: ["proyecto"]
            }}
            defaultColumnOrder={[
              "proyecto",
              "status",
              "customerId",
              "producto",
              "m2",
              "total",
              "cierre",
              "expirationDate"
            ]}
            defaultColumnVisibility={{
              quoteId: false,
              // Carbon's Table only grows columns; with Producto the 1440 list scrolls sideways.
              producto: false,
              cierre: false,
              customerReference: false,
              salesPersonId: false,
              estimatorId: false,
              assignee: false,
              dueDate: false,
              locationName: false,
              expirationDate: false,
              createdAt: false,
              createdBy: false,
              updatedAt: false,
              updatedBy: false
            }}
            primaryAction={
              <>
                {!isPhone && facts}
                {createButton}
              </>
            }
            withSelectableRows={!readOnly}
            rowSelection={selection}
            onRowSelectionChange={setSelection}
            renderActions={readOnly ? undefined : renderActions}
            renderContextMenu={renderContextMenu}
            table="quote"
            title={
              readOnly
                ? t({ message: "SAE Quotes", context: "quote" })
                : t`Quotes`
            }
            withSavedView
          />
        </div>
        <QuoteCopyModal
          quoteId={copying ?? ""}
          open={copying !== null}
          onClose={() => setCopying(null)}
        />
        <QuoteAssignModal
          quoteIds={assigning}
          open={assigning.length > 0}
          onClose={() => setAssigning([])}
          onAssigned={clearAssigning}
        />
        <DiscardRequestDialog
          quoteIds={discarding}
          open={discarding.length > 0}
          onClose={() => setDiscarding([])}
          onFailed={(failed) =>
            // The ones that went through leave the selection; the failed stay.
            setSelection(Object.fromEntries(failed.map((id) => [id, true])))
          }
        />
      </div>
    );
  }
);

QuotesTable.displayName = "QuotesTable";

export default QuotesTable;
