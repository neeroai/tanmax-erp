// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCompanyTimeZone } from "@carbon/database";
import { datetime } from "@carbon/utils";
import type { LoaderFunctionArgs } from "react-router";
import {
  lifecycleStatus,
  OVERDUE_FROM
} from "~/modules/sales/quotes.tanmax.ciclo";
import {
  closeMark,
  FOLLOW_UP_STATUSES,
  followUpSummary
} from "~/modules/sales/quotes.tanmax.seguimiento";
import { diasRestantes } from "~/modules/sales/quotes.tanmax.vigencia";
import {
  CONTRACTS_PAGING,
  CUSTOMER_STATUSES_PAGING,
  CUSTOMER_TYPES_PAGING,
  CUSTOMERS_PAGING,
  getBaseCatalog,
  getContracts,
  getCustomerStatuses,
  getCustomers,
  getCustomerTypes,
  getNoQuoteReasons,
  getOrderListAggregates,
  getOrderTabSummary,
  getQuoteFollowUps,
  getQuoteListAggregates,
  getQuoteTabSummary,
  getPricingRules,
  getQuotes,
  getRentalAgreements,
  getReturnReasons,
  getSalesOrders,
  getSalesReturnOrders,
  getSalesRFQs,
  NO_QUOTE_REASONS_PAGING,
  PRICE_LIST_PAGING,
  PRICING_RULES_PAGING,
  QUOTES_PAGING,
  RENTAL_AGREEMENTS_PAGING,
  RETURN_REASONS_PAGING,
  resolvePriceList,
  SALES_ORDERS_PAGING,
  SALES_RETURN_ORDERS_PAGING,
  SALES_RFQS_PAGING
} from "~/modules/sales/sales.service";
import {
  CUSTOMER_PORTALS_PAGING,
  getCustomerPortals
} from "~/modules/shared/shared.service";
import { path } from "~/utils/path";
import type { ListDefinition } from "./index.server";
import { searchList } from "./index.server";
import { loadListPage } from "./load.server";

export const salesOrdersList = searchList({
  key: "sales-orders",
  gate: { "sales.salesOrders": "View" },
  paging: SALES_ORDERS_PAGING,
  service: getSalesOrders,
  params: { status: "status", customerId: "customerId", estado: "estado" }
});

export const quotesList = searchList({
  key: "quotes",
  gate: { "sales.quotes": "View" },
  paging: QUOTES_PAGING,
  service: getQuotes,
  params: {
    estado: "estado",
    origen: "origen",
    atencion: "atencion",
    espera: "espera"
  }
});

export const salesRfqsList = searchList({
  key: "sales-rfqs",
  gate: { "sales.rfqs": "View" },
  paging: SALES_RFQS_PAGING,
  service: getSalesRFQs
});

export const salesReturnOrdersList = searchList({
  key: "sales-return-orders",
  gate: { "sales.returns": "View" },
  paging: SALES_RETURN_ORDERS_PAGING,
  service: getSalesReturnOrders,
  params: { status: "status", customerId: "customerId" }
});

export const customersList = searchList({
  key: "customers",
  gate: { "sales.customers": "View" },
  paging: CUSTOMERS_PAGING,
  service: getCustomers
});

// Service contracts and project contracts share one query; each billing
// basis is its own list.
export const contractsList = searchList({
  key: "contracts",
  gate: { "sales.serviceContracts": "View" },
  paging: CONTRACTS_PAGING,
  service: getContracts,
  params: { billingBasis: () => "Schedule" }
});

export const projectContractsList = searchList({
  key: "project-contracts",
  gate: { "sales.projectContracts": "View" },
  paging: CONTRACTS_PAGING,
  service: getContracts,
  params: { billingBasis: () => "Project" }
});

export const rentalAgreementsList = searchList({
  key: "rental-agreements",
  gate: { "sales.rentalAgreements": "View" },
  paging: RENTAL_AGREEMENTS_PAGING,
  service: getRentalAgreements
});

// With a customer, a customer type or `scope=all` (every customer) in the URL,
// the list resolves that scope's prices; without one, it shows the base catalog.
export const priceListList = {
  key: "price-list",
  gate: { "sales.priceLists": "View" },
  ...PRICE_LIST_PAGING,
  query: async (
    client,
    companyId,
    { params, limit, cursor, exactCount, sorts, filters }
  ) => {
    const search = params.get("search") ?? undefined;
    const customerId = params.get("customerId") ?? undefined;
    const customerTypeId = params.get("customerTypeId") ?? undefined;
    const allCustomers = params.get("scope") === "all";
    const rawQuantity = Number(params.get("quantity") ?? "1");
    const quantity =
      Number.isFinite(rawQuantity) && rawQuantity >= 0 ? rawQuantity : 1;

    const result =
      customerId || customerTypeId || allCustomers
        ? await resolvePriceList(client, companyId, {
            customerId,
            customerTypeId,
            allCustomers,
            quantity,
            search,
            limit,
            cursor,
            exactCount,
            sorts,
            filters
          })
        : await getBaseCatalog(client, companyId, {
            search,
            limit,
            cursor,
            exactCount,
            sorts,
            filters
          });

    return result;
  }
} satisfies ListDefinition;

export const pricingRulesList = searchList({
  key: "pricing-rules",
  gate: { "sales.pricingRules": "View" },
  paging: PRICING_RULES_PAGING,
  service: getPricingRules,
  params: { search: (params) => params.get("search") ?? undefined }
});

export const customerPortalsList = searchList({
  key: "customer-portals",
  gate: { "sales.portals": "View" },
  paging: CUSTOMER_PORTALS_PAGING,
  service: getCustomerPortals
});

export const customerStatusesList = searchList({
  key: "customer-statuses",
  gate: { "sales.statuses": "View" },
  paging: CUSTOMER_STATUSES_PAGING,
  service: getCustomerStatuses
});

export const customerTypesList = searchList({
  key: "customer-types",
  gate: { "sales.types": "View" },
  paging: CUSTOMER_TYPES_PAGING,
  service: getCustomerTypes
});

export const noQuoteReasonsList = searchList({
  key: "no-quote-reasons",
  gate: { "sales.noQuoteReasons": "View" },
  paging: NO_QUOTE_REASONS_PAGING,
  service: getNoQuoteReasons
});

export const returnReasonsList = searchList({
  key: "return-reasons",
  gate: { "sales.returnReasons": "View" },
  paging: RETURN_REASONS_PAGING,
  service: getReturnReasons
});

export const salesLists: Record<string, ListDefinition> = {
  [salesOrdersList.key]: salesOrdersList,
  [quotesList.key]: quotesList,
  [salesRfqsList.key]: salesRfqsList,
  [salesReturnOrdersList.key]: salesReturnOrdersList,
  [customersList.key]: customersList,
  [contractsList.key]: contractsList,
  [projectContractsList.key]: projectContractsList,
  [rentalAgreementsList.key]: rentalAgreementsList,
  [priceListList.key]: priceListList,
  [pricingRulesList.key]: pricingRulesList,
  [customerPortalsList.key]: customerPortalsList,
  [customerStatusesList.key]: customerStatusesList,
  [customerTypesList.key]: customerTypesList,
  [noQuoteReasonsList.key]: noQuoteReasonsList,
  [returnReasonsList.key]: returnReasonsList
};

/** Tanmax v1: the quote list loader; `origen` "sae" reads SAE quotes, null leaves them out. */
export async function loadQuotesPage(
  request: LoaderFunctionArgs["request"],
  origen: "sae" | null
) {
  return loadListPage(request, quotesList, {
    dataKey: "quotes",
    bypassRls: true,
    params: ({ params }) => {
      const next = new URLSearchParams(params);
      next.delete("origen");
      if (origen) next.set("origen", origen);
      return next;
    },
    firstPage: async ({ client, companyId }) => ({
      summary: await getQuoteTabSummary(client, companyId, origen)
    }),
    mapRows: async (rows, { client, companyId }) => {
      const aggregates = await getQuoteListAggregates(
        client,
        companyId,
        rows.map((row) => row.id as string).filter(Boolean)
      );
      const customerIds = [
        ...new Set(rows.map((row) => row.customerId as string).filter(Boolean))
      ];
      const customerNames: Record<string, string> = {};
      if (customerIds.length > 0) {
        const { data: customers, error: customerError } = await client
          .from("customer")
          .select("id,name")
          .in("id", customerIds);
        if (customerError) throw new Error(customerError.message);
        for (const c of customers ?? []) customerNames[c.id] = c.name;
      }
      // COT-E7: «Vencida» is computed against today in the company timezone.
      const today = datetime
        .today(await getCompanyTimeZone(client, companyId))
        .toString();
      const followUps = await getQuoteFollowUps(client, companyId, [
        ...new Set(rows.map((row) => row.quoteId as string).filter(Boolean))
      ]);
      if (followUps.error) throw new Error(followUps.error.message);
      const followUpOf = (row: (typeof rows)[number]) => {
        const summary = followUpSummary(
          (followUps.data ?? []).filter((entry) => entry.folio === row.quoteId),
          row.id as string
        );
        // A quote that left the follow-up carries no mark.
        const open = FOLLOW_UP_STATUSES.includes(row.status as string);
        return {
          cierre: summary.expectedCloseDate,
          recibida: summary.received,
          marca: open ? closeMark(summary.expectedCloseDate, today) : null
        };
      };
      return rows.map((row) => ({
        ...row,
        tmx: {
          ...followUpOf(row),
          // Only a quote out with the customer runs down its vigencia (COT-C14).
          quedan: OVERDUE_FROM.includes(row.status as string)
            ? diasRestantes(row.expirationDate as string | null, today)
            : null,
          estado: lifecycleStatus(
            row.status as string,
            row.expirationDate as string | null,
            today
          ),
          ...(aggregates[row.id as string] ?? {
            producto: null,
            m2: 0,
            total: 0,
            incompleto: false
          }),
          cliente: customerNames[row.customerId as string] ?? null
        }
      }));
    },
    onError: {
      redirectTo: path.to.authenticatedRoot,
      message: "Failed to fetch quotes"
    }
  });
}

/** Tanmax v1 Pedidos: the orders page with tab counts, facts and each row's project. */
export async function loadOrdersPage(request: LoaderFunctionArgs["request"]) {
  return loadListPage(request, salesOrdersList, {
    dataKey: "salesOrders",
    bypassRls: true,
    firstPage: async ({ client, companyId }) => ({
      summary: await getOrderTabSummary(client, companyId)
    }),
    mapRows: async (rows, { client, companyId }) => {
      const aggregates = await getOrderListAggregates(
        client,
        companyId,
        rows.map((row) => ({
          id: row.id as string,
          opportunityId: (row.opportunityId as string | null) ?? null
        }))
      );
      const customerIds = [
        ...new Set(rows.map((row) => row.customerId as string).filter(Boolean))
      ];
      const customerNames: Record<string, string> = {};
      if (customerIds.length > 0) {
        const { data: customers, error: customerError } = await client
          .from("customer")
          .select("id,name")
          .in("id", customerIds);
        if (customerError) throw new Error(customerError.message);
        for (const c of customers ?? []) customerNames[c.id] = c.name;
      }
      return rows.map((row) => ({
        ...row,
        tmx: {
          ...(aggregates[row.id as string] ?? {
            proyecto: null,
            total: null,
            incompleto: false
          }),
          cliente: customerNames[row.customerId as string] ?? null
        }
      }));
    },
    onError: {
      redirectTo: path.to.authenticatedRoot,
      message: "Failed to fetch sales orders"
    }
  });
}
