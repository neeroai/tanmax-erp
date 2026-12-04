// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  Badge,
  Button,
  Checkbox,
  cn,
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
  HStack,
  MENU_ITEM_SHORTCUTS,
  MenuIcon,
  MenuItem,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useDisclosure,
  useViewport
} from "@carbon/react";
import { DEFAULT_CURRENCY_DECIMALS, formatMoney } from "@carbon/utils";
import {
  getLocalTimeZone,
  isSameDay,
  parseDate,
  today
} from "@internationalized/date";
import { Trans, useLingui } from "@lingui/react/macro";
import type { ColumnDef } from "@tanstack/react-table";
import type { ReactNode } from "react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  LuBookMarked,
  LuCalendar,
  LuCheck,
  LuCreditCard,
  LuDollarSign,
  LuEllipsisVertical,
  LuFactory,
  LuFolder,
  LuHammer,
  LuLayers,
  LuLoader,
  LuMapPin,
  LuPencil,
  LuQrCode,
  LuSquareUser,
  LuStar,
  LuTrash,
  LuTriangleAlert,
  LuTruck,
  LuUser
} from "react-icons/lu";
import { Link, useSearchParams } from "react-router";
import {
  CustomerAvatar,
  DateTime,
  EmployeeAvatar,
  Hyperlink,
  ItemThumbnail,
  Table
} from "~/components";
import { Enumerable } from "~/components/Enumerable";
import { useLocations } from "~/components/Form/Location";
import { usePaymentTerm } from "~/components/Form/PaymentTerm";
import { useShippingMethod } from "~/components/Form/ShippingMethod";
import { useLineItemRows } from "~/components/LineItemRows";
import { ConfirmDelete } from "~/components/Modals";
import { NewAction } from "~/components/New";
import type { InfiniteOptions } from "~/components/Table";
import { useCurrencyFormatter, usePermissions } from "~/hooks";
import { useCustomColumns } from "~/hooks/useCustomColumns";
import type { jobStatus } from "~/modules/production/production.models";
import JobStatus from "~/modules/production/ui/Jobs/JobStatus";
import { useCustomers, usePeople } from "~/stores";
import { path } from "~/utils/path";
import { orderTabs, orderTipoLabel } from "../../orders.tanmax";
import { salesOrderStatusType } from "../../sales.models";
import type { SalesOrderJob, SalesOrderListItem } from "../../types";
import SalesStatus from "./SalesStatus";
import { useSalesOrder } from "./useSalesOrder";

type OrderListRow = SalesOrderListItem & {
  tmx?: {
    proyecto: string | null;
    cliente?: string | null;
    total?: number | null;
    incompleto?: boolean;
  };
};

type SalesOrdersTableProps = {
  data: SalesOrderListItem[];
  count: number;
  infinite: InfiniteOptions;
  summary?: {
    tabCounts: Record<string, number>;
    enProduccion: number;
    listos: number;
    sinRequisitos: number;
    enFabrica: number;
  };
};

const usd = (n: number) =>
  formatMoney(n, "en-US", "USD", DEFAULT_CURRENCY_DECIMALS);

// Compact «18 dic 26»: the column must show it whole at 1440.
const shortDate = (value: string) =>
  new Intl.DateTimeFormat("es-MX", {
    day: "numeric",
    month: "short",
    year: "2-digit",
    timeZone: "UTC"
  })
    .format(new Date(value))
    .replace(/\./g, "");

const customFieldOf = (row: SalesOrderListItem, key: string) => {
  const value = (row.customFields as Record<string, unknown> | null)?.[key];
  return typeof value === "string" && value ? value : null;
};

/** An order with no priced line has no total: «—», never $0 (null is not 0). */
const totalText = (row: OrderListRow) =>
  row.tmx?.total == null ? "—" : usd(row.tmx.total);

const IncompletoChip = () => {
  const { t } = useLingui();
  return (
    <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
      {t({ message: "Incomplete", context: "order" })}
    </span>
  );
};

const IconWithTooltip = ({
  icon,
  tooltip
}: {
  icon: ReactNode;
  tooltip?: string;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span className="inline-flex">{icon}</span>
    </TooltipTrigger>
    {tooltip ? (
      <TooltipContent>
        <p>{tooltip}</p>
      </TooltipContent>
    ) : null}
  </Tooltip>
);

const SalesOrdersTable = memo((props: SalesOrdersTableProps) => {
  const { data, count, infinite, summary } = props;
  const { t } = useLingui();
  const { isPhone } = useViewport();
  const [searchParams] = useSearchParams();
  const estado = searchParams.get("estado") ?? "todos";
  const permissions = usePermissions();
  const currencyFormatter = useCurrencyFormatter();

  const [selectedSalesOrder, setSelectedSalesOrder] =
    useState<SalesOrderListItem | null>(null);

  const deleteSalesOrderModal = useDisclosure();

  const [people] = usePeople();
  const [customers] = useCustomers();
  const shippingMethods = useShippingMethod();
  const paymentTerms = usePaymentTerm();
  const locations = useLocations();
  const todaysDate = useMemo(() => today(getLocalTimeZone()), []);

  const { edit } = useSalesOrder();

  const customColumns = useCustomColumns<OrderListRow>("salesOrder");

  const columns = useMemo<ColumnDef<OrderListRow>[]>(() => {
    const defaultColumns: ColumnDef<OrderListRow>[] = [
      {
        id: "folio",
        size: 110,
        header: t({ message: "SAE folio", context: "order" }),
        enableSorting: false,
        cell: ({ row }) => {
          const folio = customFieldOf(row.original, "saeFolio");
          return (
            <Link
              to={path.to.salesOrderDetails(row.original.id!)}
              className="font-medium text-foreground"
            >
              <div className="flex max-w-[130px] flex-col items-start">
                <span className="truncate font-bold">
                  {folio ?? row.original.salesOrderId}
                </span>
                <span className="text-xs font-normal text-muted-foreground">
                  {folio
                    ? row.original.salesOrderId
                    : t({ message: "No SAE folio", context: "order" })}
                </span>
              </div>
            </Link>
          );
        },
        meta: {
          shrinkToFit: true,
          icon: <LuFolder />,
          mobile: "P1",
          mobileCell: ({ row }) => (
            <span>
              {customFieldOf(row.original, "saeFolio") ??
                row.original.salesOrderId}
            </span>
          )
        }
      },
      {
        id: "clienteProyecto",
        size: 150,
        header: t({ message: "Customer · Project", context: "order" }),
        enableSorting: false,
        cell: ({ row }) => {
          const cliente =
            row.original.tmx?.cliente ??
            customers?.find((c) => c.id === row.original.customerId)?.name ??
            "";
          const proyecto =
            customFieldOf(row.original, "proyecto") ??
            row.original.tmx?.proyecto ??
            null;
          return (
            <div className="flex max-w-[135px] flex-col">
              <span className="break-words font-bold !whitespace-normal">
                {cliente}
              </span>
              <span
                className="truncate text-xs text-muted-foreground"
                title={proyecto ?? undefined}
              >
                {proyecto ??
                  t({ message: "Without project", context: "order" })}
              </span>
            </div>
          );
        },
        meta: {
          icon: <LuSquareUser />,
          mobile: "P3",
          mobileCell: ({ row }) => {
            const cliente =
              row.original.tmx?.cliente ??
              customers?.find((c) => c.id === row.original.customerId)?.name ??
              "";
            const proyecto =
              customFieldOf(row.original, "proyecto") ??
              row.original.tmx?.proyecto;
            return (
              <span className="break-words !whitespace-normal">
                {cliente}
                {proyecto ? ` · ${proyecto}` : ""}
              </span>
            );
          }
        }
      },
      {
        id: "tipo",
        size: 80,
        header: t({ message: "Type", context: "order" }),
        enableSorting: false,
        cell: ({ row }) => {
          const tipo = customFieldOf(row.original, "tipo");
          const label =
            tipo && tipo in orderTipoLabel
              ? t(orderTipoLabel[tipo as keyof typeof orderTipoLabel])
              : (tipo ?? "—");
          return <span>{label}</span>;
        },
        meta: {
          shrinkToFit: true,
          icon: <LuLayers />
        }
      },
      {
        id: "produccion",
        size: 120,
        header: t({ message: "Production", context: "order" }),
        enableSorting: false,
        cell: ({ row }) => <SalesStatus status={row.original.status} />,
        meta: {
          shrinkToFit: true,
          icon: <LuHammer />,
          mobile: "P2",
          mobilePill: true,
          mobileCell: ({ row }) => (
            <span className="flex flex-wrap items-center gap-1.5">
              <SalesStatus status={row.original.status} />
              {row.original.tmx?.incompleto ? <IncompletoChip /> : null}
            </span>
          )
        }
      },
      {
        id: "cobro",
        size: 90,
        header: t({ message: "Payment", context: "order" }),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.status === "Invoiced" ? (
            <span>{t({ message: "Invoiced", context: "order" })}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        meta: {
          shrinkToFit: true,
          icon: <LuCreditCard />
        }
      },
      {
        id: "programada",
        size: 120,
        header: t({ message: "Scheduled", context: "order" }),
        enableSorting: false,
        cell: ({ row }) =>
          row.original.receiptPromisedDate ? (
            <span className="whitespace-nowrap">
              {shortDate(row.original.receiptPromisedDate)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
        meta: {
          shrinkToFit: true,
          icon: <LuCalendar />
        }
      },
      {
        id: "total",
        size: 110,
        header: () => (
          <span className="block text-right">
            {t({ message: "Total (USD)", context: "order" })}
          </span>
        ),
        enableSorting: false,
        cell: ({ row }) => (
          <span className="flex flex-col items-end gap-0.5 text-right">
            <span>{totalText(row.original)}</span>
            {row.original.tmx?.incompleto ? <IncompletoChip /> : null}
          </span>
        ),
        meta: {
          shrinkToFit: true,
          icon: <LuDollarSign />,
          mobileCell: ({ row }) => <span>{totalText(row.original)}</span>,
          filterHeader: t({ message: "Total (USD)", context: "order" }),
          mobile: "P2"
        }
      },
      {
        accessorKey: "salesOrderId",
        header: t`Sales Order Number`,
        cell: ({ row }) => (
          <HStack>
            <ItemThumbnail
              size="md"
              thumbnailPath={row.original.thumbnailPath}
              // @ts-expect-error
              type={row.original.itemType}
            />
            <Hyperlink to={path.to.salesOrderDetails(row.original.id!)}>
              {row.original.salesOrderId}
            </Hyperlink>
          </HStack>
        ),
        meta: {
          mobile: "P1",
          icon: <LuBookMarked />
        }
      },
      {
        id: "customerId",
        header: t`Customer`,
        cell: ({ row }) => {
          return <CustomerAvatar customerId={row.original.customerId} />;
        },
        meta: {
          mobile: "P3",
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
        accessorKey: "displayStatus",
        header: t`Status`,
        cell: ({ row }) => <SalesStatus status={row.original.displayStatus} />,
        meta: {
          mobile: "P2",
          filter: {
            type: "static",
            options: salesOrderStatusType.map((status) => ({
              value: status,
              label: <SalesStatus status={status} />
            }))
          },
          pluralHeader: t`Statuses`,
          icon: <LuStar />
        }
      },
      {
        id: "jobs",
        header: t`Jobs`,
        cell: ({ row }) => {
          const jobs = (row.original.jobs ?? []) as SalesOrderJob[];
          const lines =
            (row.original.lines as {
              id: string;
              saleQuantity: number;
              methodType:
                | "Purchase to Order"
                | "Make to Order"
                | "Pull from Inventory";
            }[]) ?? [];

          if (
            lines.length === 0 ||
            lines.every((line) => line.methodType !== "Make to Order")
          ) {
            return null;
          }

          const everyMadeLineHasSufficientJobs = lines.every((line) => {
            if (line.methodType !== "Make to Order") return true;
            const relevantJobs =
              jobs.filter?.((job) => job.salesOrderLineId === line.id) ?? [];
            const totalJobQuantity = relevantJobs.reduce(
              (acc, job) => acc + job.quantity,
              0
            );

            return totalJobQuantity >= line.saleQuantity;
          });

          const everyMadeLineIsCompleted = lines.every((line) => {
            if (line.methodType !== "Make to Order") return true;
            const relevantJobs =
              jobs.filter?.((job) => job.salesOrderLineId === line.id) ?? [];
            const totalJobQuantity = relevantJobs.reduce(
              (acc, job) => acc + job.quantityComplete,
              0
            );
            return totalJobQuantity >= line.saleQuantity;
          });

          const statusIcon = everyMadeLineIsCompleted ? (
            <IconWithTooltip
              icon={<LuCheck className="w-3 h-3 mr-2 text-emerald-500" />}
            />
          ) : everyMadeLineHasSufficientJobs ? (
            <IconWithTooltip
              icon={<LuLoader className="w-3 h-3 mr-2 text-orange-500" />}
            />
          ) : (
            <IconWithTooltip
              icon={<LuTriangleAlert className="w-3 h-3 mr-2 text-red-500" />}
            />
          );

          const jobsStatusLabel = everyMadeLineIsCompleted
            ? t`complete`
            : everyMadeLineHasSufficientJobs
              ? t`in progress`
              : t`not enough jobs to cover quantity`;

          const orderId = row.original.salesOrderId;
          const jobCount = jobs.length;
          const firstJob = jobs[0];

          const jobList = (
            <div className="flex flex-col w-full gap-4 text-sm">
              {(
                jobs as {
                  id: string;
                  jobId: string;
                  dueDate?: string;
                  status: (typeof jobStatus)[number];
                }[]
              ).map((job) => (
                <div
                  key={job.id}
                  className="flex items-center justify-between gap-2"
                >
                  <Hyperlink
                    to={path.to.jobDetails(job.id)}
                    className="flex items-center justify-start gap-1"
                  >
                    {job.jobId}
                  </Hyperlink>
                  <div className="flex items-center justify-end gap-1 flex-wrap">
                    <JobStatus status={job.status} />
                    {[
                      "Draft",
                      "Planned",
                      "In Progress",
                      "Ready",
                      "Paused"
                    ].includes(job.status ?? "") && (
                      <>
                        {job.dueDate &&
                          isSameDay(parseDate(job.dueDate), todaysDate) && (
                            <JobStatus status="Due Today" />
                          )}
                        {job.dueDate && parseDate(job.dueDate) < todaysDate && (
                          <JobStatus status="Overdue" />
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          );

          return (
            <div
              className={cn(
                "flex flex-row items-center justify-center gap-2",
                !everyMadeLineHasSufficientJobs && jobs.length === 0
                  ? "justify-center"
                  : "justify-start"
              )}
            >
              {!everyMadeLineHasSufficientJobs && jobs.length === 0 && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="inline-flex">
                      <LuTriangleAlert className="w-3 h-3 mr-2 text-red-500" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="left">
                    <p>
                      <Trans>Not enough jobs to cover quantity</Trans>
                    </p>
                  </TooltipContent>
                </Tooltip>
              )}
              {jobCount === 1 && firstJob && (
                <HoverCard>
                  <HoverCardTrigger asChild>
                    <Link
                      to={path.to.jobDetails(firstJob.id)}
                      aria-label={t`Job ${firstJob.jobId} for ${orderId}, ${jobsStatusLabel}`}
                      className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Badge variant="secondary" className="cursor-pointer">
                        {statusIcon}
                        {jobs.length} <Trans>Job</Trans>
                        <LuEllipsisVertical className="w-3 h-3 ml-2" />
                      </Badge>
                    </Link>
                  </HoverCardTrigger>
                  <HoverCardContent className="w-[400px]">
                    {jobList}
                  </HoverCardContent>
                </HoverCard>
              )}
              {jobCount > 1 && (
                <Popover>
                  <PopoverTrigger
                    // "Jobs for X: 3" needs no plural agreement, so no plural() here: with
                    // variables inside its branches it is left to run at render and throws.
                    aria-label={t`Jobs for ${orderId}: ${jobCount}, ${jobsStatusLabel}`}
                    className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Badge variant="secondary" className="cursor-pointer">
                      {statusIcon}
                      {jobs.length} <Trans>Jobs</Trans>
                      <LuEllipsisVertical className="w-3 h-3 ml-2" />
                    </Badge>
                  </PopoverTrigger>
                  <PopoverContent
                    className="w-[400px]"
                    aria-label={t`Jobs for ${orderId}`}
                  >
                    {jobList}
                  </PopoverContent>
                </Popover>
              )}
            </div>
          );
        },
        meta: {
          icon: <LuFactory />,
          exportValue: (row) => {
            const jobs = (row.jobs ?? []) as SalesOrderJob[];
            return jobs.map((job) => job.jobId).join(", ");
          }
        }
      },
      {
        accessorKey: "customerReference",
        header: t`Customer PO`,
        cell: (item) => item.getValue(),
        meta: {
          icon: <LuQrCode />
        }
      },
      {
        accessorKey: "orderDate",
        header: t`Order Date`,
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
        accessorKey: "orderTotal",
        header: t`Order Total`,
        cell: (item) => currencyFormatter.format(item.getValue<number>()),
        meta: {
          mobile: "P2",
          icon: <LuDollarSign />,
          formatter: currencyFormatter.format,
          // Phones sum incomplete orders and desktop has no such bar.
          renderTotal: !isPhone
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
            options: people.map((employee) => ({
              value: employee.id,
              label: employee.name
            }))
          },
          icon: <LuUser />
        }
      },
      {
        accessorKey: "receiptPromisedDate",
        header: t`Promised Date`,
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
        accessorKey: "shippingMethodId",
        header: t`Shipping Method`,
        cell: (item) => (
          <Enumerable
            value={
              shippingMethods.find((sm) => sm.value === item.getValue<string>())
                ?.label ?? null
            }
          />
        ),
        meta: {
          icon: <LuTruck />
        }
      },
      {
        accessorKey: "locationId",
        header: t`Location`,
        cell: ({ row }) => (
          <Enumerable
            value={
              locations.find((l) => l.value === row.original.locationId)
                ?.label ?? null
            }
          />
        ),
        meta: {
          icon: <LuMapPin />,
          filter: {
            type: "static",
            options: locations.map((l) => ({
              value: l.value,
              label: <Enumerable value={l.label} />
            }))
          }
        }
      },
      {
        accessorKey: "paymentTermId",
        header: t`Payment Terms`,
        cell: (item) => (
          <Enumerable
            value={
              paymentTerms.find((pt) => pt.value === item.getValue<string>())
                ?.label ?? null
            }
          />
        ),
        meta: {
          icon: <LuCreditCard />
        }
      },
      {
        accessorKey: "dropShipment",
        header: t`Drop Shipment`,
        cell: (item) => (
          <Checkbox
            aria-label={t`Drop Shipment`}
            isChecked={item.getValue<boolean>()}
          />
        ),
        meta: {
          filter: {
            type: "static",
            options: [
              {
                value: "true",
                label: t`Yes`
              },
              {
                value: "false",
                label: t`No`
              }
            ]
          },
          pluralHeader: t`Drop Shipment Statuses`,
          icon: <LuTruck />
        }
      },
      {
        id: "createdBy",
        header: t`Created By`,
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

    return [...defaultColumns, ...customColumns];
  }, [
    customers,
    people,
    locations,
    customColumns,
    todaysDate,
    currencyFormatter,
    shippingMethods,
    paymentTerms,
    t,
    isPhone
  ]);

  const renderContextMenu = useMemo(() => {
    return (row: SalesOrderListItem) => (
      <>
        <MenuItem
          shortcut={MENU_ITEM_SHORTCUTS.edit}
          disabled={!permissions.has({ "sales.salesOrders": "View" })}
          onClick={() => edit(row)}
        >
          <MenuIcon icon={<LuPencil />} />
          <Trans>Edit</Trans>
        </MenuItem>

        {/*<MenuItem
            disabled={
              !["To Recieve", "To Receive and Invoice"].includes(
                row.status ?? ""
              ) || !permissions.has({ "inventory.receipts": "Edit" })
            }
            onClick={() => {
              receive(row);
            }}
          >
            <MenuIcon icon={<MdCallReceived />} />
            Receive
          </MenuItem>*/}
        <MenuItem
          shortcut={MENU_ITEM_SHORTCUTS.delete}
          disabled={!permissions.has({ "sales.salesOrders": "Full" })}
          destructive
          onClick={() => {
            setSelectedSalesOrder(row);
            deleteSalesOrderModal.onOpen();
          }}
        >
          <MenuIcon icon={<LuTrash />} />
          <Trans>Delete</Trans>
        </MenuItem>
      </>
    );
  }, [deleteSalesOrderModal, edit, permissions /*receive*/]);

  const lineItemRows = useLineItemRows<OrderListRow>("sales-orders");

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
    <div
      ref={tabsRef}
      className="flex flex-nowrap items-center gap-1 overflow-x-auto whitespace-nowrap border-b border-border bg-card pb-2 md:flex-wrap"
    >
      {orderTabs.map((tab) => {
        const active = estado === tab.key;
        return (
          <Link
            key={tab.key}
            data-active={active ? "" : undefined}
            to={tab.key === "todos" ? "?" : `?estado=${tab.key}`}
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
  );

  const facts = (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 pr-2 text-sm">
      <Link to="?estado=produccion" className="hover:underline">
        <span className="text-lg font-bold">{summary?.enProduccion ?? 0}</span>{" "}
        <span className="text-muted-foreground">
          {t({ message: "in production", context: "order" })}
        </span>
      </Link>
      <Link to="?estado=terminados" className="hover:underline">
        <span className="text-lg font-bold">{summary?.listos ?? 0}</span>{" "}
        <span className="text-muted-foreground">
          {(summary?.listos ?? 0) === 1
            ? t({ message: "ready to install", context: "order" })
            : t({ message: "ready to install (plural)", context: "order" })}
        </span>
      </Link>
      <span>
        <span className="text-lg font-bold">
          {usd(summary?.enFabrica ?? 0)}
        </span>{" "}
        <span className="text-muted-foreground">
          {t({ message: "in the factory · USD", context: "order" })}
        </span>
      </span>
      {(summary?.sinRequisitos ?? 0) > 0 ? (
        <Link to={path.to.salesOrderRequirements} className="hover:underline">
          <span className="text-lg font-bold">{summary?.sinRequisitos}</span>{" "}
          <span className="text-muted-foreground">
            {t({ message: "with missing papers", context: "order" })}
          </span>
        </Link>
      ) : null}
    </div>
  );

  // Phones: the dock pill floats over the page end; leave room for it.
  const phonePad =
    "max-md:pb-[calc(var(--dock-height,0px)+env(safe-area-inset-bottom)+1rem)]";

  return (
    <div className={`flex h-full w-full flex-col ${phonePad}`}>
      {isPhone && (
        <div className="px-4">
          {facts}
          {tabsStrip}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <Table<OrderListRow>
          belowTitle={isPhone ? undefined : tabsStrip}
          getRowLabel={(row) => row.salesOrderId ?? undefined}
          count={count}
          columns={columns}
          data={data as OrderListRow[]}
          {...lineItemRows}
          infinite={infinite}
          defaultColumnPinning={{
            left: ["folio"]
          }}
          defaultColumnOrder={[
            "folio",
            "clienteProyecto",
            "tipo",
            "produccion",
            "cobro",
            "programada",
            "total"
          ]}
          defaultColumnVisibility={{
            salesOrderId: false,
            customerId: false,
            displayStatus: false,
            jobs: false,
            customerReference: false,
            orderDate: false,
            orderTotal: false,
            assignee: false,
            receiptPromisedDate: false,
            shippingMethodId: false,
            locationId: false,
            paymentTermId: false,
            dropShipment: false,
            createdBy: false,
            createdAt: false,
            updatedBy: false,
            updatedAt: false
          }}
          primaryAction={
            <>
              {!isPhone && facts}
              {permissions.has({ "sales.salesOrders": "Create" }) && (
                <NewAction
                  label={t({ message: "New order", context: "order" })}
                  to={path.to.newSalesOrder}
                >
                  <Button asChild variant="primary">
                    <Link to={path.to.newSalesOrder}>
                      {t({ message: "New order", context: "order" })}
                    </Link>
                  </Button>
                </NewAction>
              )}
            </>
          }
          renderContextMenu={renderContextMenu}
          title={t({ message: "Orders", context: "order" })}
          table="salesOrder"
          withSavedView
        />
      </div>

      {selectedSalesOrder && selectedSalesOrder.id && (
        <ConfirmDelete
          action={path.to.deleteSalesOrder(selectedSalesOrder.id)}
          isOpen={deleteSalesOrderModal.isOpen}
          name={selectedSalesOrder.salesOrderId!}
          text={t`Are you sure you want to delete ${selectedSalesOrder.salesOrderId!}? This cannot be undone.`}
          onCancel={() => {
            deleteSalesOrderModal.onClose();
          }}
          onSubmit={() => {
            deleteSalesOrderModal.onClose();
          }}
        />
      )}
    </div>
  );
});
SalesOrdersTable.displayName = "SalesOrdersTable";

export default SalesOrdersTable;
