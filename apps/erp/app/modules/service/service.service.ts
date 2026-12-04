// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

export { readOfficeVisitRequestAttachment } from "./service.visit-attachment-reader";
import { readOfficeVisitRequestAttachment } from "./service.visit-attachment-reader";

// The building blocks of the service module: reads and writes of customer
// assets and service jobs. The operations that run them are in
// `service.server.ts`.

import { createHash, randomBytes } from "node:crypto";
import { InvalidInputError, NotFoundError } from "@carbon/api/errors";
import type { PermissionRule } from "@carbon/api/permissions";
import {
  type PostServiceJobResult,
  postServiceJobInput
} from "@carbon/api/postings";
import type {
  CarbonError,
  ServiceContext
} from "@carbon/api/service-fn.server";
import type { Database, Json } from "@carbon/database";
import {
  fetchAllByIds,
  fetchAllRecords,
  getCompanyTimeZone,
  journalReference
} from "@carbon/database";
import { DOCUMENT_JOURNAL_STATUSES } from "@carbon/database/accounting-posting";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { withTransaction } from "@carbon/database/client";
import {
  type AutomaticJournalStatus,
  journalPostingStatus,
  postingStatusFor,
  readAccountingCutoverDate,
  resolveDefaultAccount
} from "@carbon/database/journal-posting-status";
import { inOrder, maybeSingle, rpcValue } from "@carbon/database/rows";
import { getNextSequence } from "@carbon/database/sequence";
import { ServiceJobEstimateEmail } from "@carbon/documents/email";
import { storage } from "@carbon/files";
import { trigger } from "@carbon/jobs";
import { getLogger } from "@carbon/logger";
import { NotificationEvent } from "@carbon/notifications";
import {
  coverageAccountRole,
  datetime,
  documentHasImages,
  EPSILON,
  isServiceJobLocked,
  manualHoursForDay,
  richTextToPlainText,
  round,
  textToRichTextDoc,
  toBaseAmount
} from "@carbon/utils";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import {
  approveRequest,
  createApprovalRequest,
  getApprovalRuleByAmount,
  getApproverUserIdsForRule,
  isApprovalRequired,
  rejectRequest
} from "@tanmax/plataforma/approvals.server";
import { sql, type Transaction } from "kysely";
import { nanoid } from "nanoid";
import { render } from "react-email";
import { z } from "zod";
import { getLegacyVisitClient } from "~/utils/legacy-visits-client.server";
import type { GenericQueryFilters } from "~/utils/query";
import { listCount, LIST_COUNT, setGenericQueryFilters } from "~/utils/query";
import { stripSpecialCharacters } from "~/utils/string";
import type { LineTax } from "../accounting/accounting.utils";
import {
  diffLaborGroups,
  type LaborDimension,
  type LaborGroup,
  withoutSupersededEntries
} from "../resources/resources.service";
import {
  getCustomerContact,
  refreshSalesReturnOrderStatus
} from "../sales/sales.service";
import {
  allocateJournalLineIds,
  createAdjustmentJournal,
  customerLineTaxes,
  invokePosting,
  isActiveCompanyEmployee,
  isPostingLocked,
  refuseUnlessOwned,
  resolveAccountingPeriod,
  TIME_ENTRY_BEFORE_CUTOVER_ERROR
} from "../shared/shared.service";
import { getUser } from "../users/users.service";
import { planServiceJobInvoiceLines } from "./service-job-invoice-plan";
import {
  buildCoverageReclassLines,
  buildServiceTimeCostGroups,
  type ServiceJobJournalLine,
  serviceCoverageAccount
} from "./service-job-plan";
import { readAssignmentPages } from "./service.assignment-pages";
import {
  frozenLegacyRequestSchema,
  scanFrozenLegacyRequests
} from "./service.legacy-frozen-requests";
import { observeLegacyAppointments } from "./service.legacy-inventory";
import { observeLegacyRequests } from "./service.legacy-requests";
import type {
  customerAssetPatchValidator,
  customerAssetValidator,
  ServiceBillingMethod,
  ServiceCoverage,
  ServiceEstimateStatus,
  ServiceJobPriority,
  ServiceJobStatus,
  ServiceWorkSite,
  serviceJobAssignmentValidator,
  serviceJobEstimateLineValidator,
  serviceJobItemValidator,
  serviceJobTimeValidator,
  WarrantyStatus
} from "./service.models";
import {
  serviceBillingMethods,
  serviceJobPriorities,
  type serviceJobUpdateFields,
  serviceWorkSites
} from "./service.models";
import {
  acceptCustomerVisitRequestValidator,
  approveCustomerCancellationValidator,
  customerVisitRequestDecisionValidator,
  defaultVisitTypes,
  isVisitDay,
  legacyCustomerVisitChangeValidator,
  legacyCustomerVisitRequestValidator,
  legacyExternalCustomerVisitRequestValidator,
  legacyVisitIdentityReconciliationValidator,
  legacyVisitReferenceReconciliationValidator,
  legacyVisitResourceReconciliationValidator,
  legacyVisitCoverageValidator,
  legacyVisitReservationReconciliationValidator,
  legacyReservationSnapshotValidator,
  rescheduleCustomerVisitRequestValidator,
  resolveCustomerVisitRequestSiteValidator,
  type VisitSlot,
  type VisitStatus,
  visitRefusalCode
} from "./service.visits";

type Client = SupabaseClient<Database>;

const logger = getLogger("erp", "service");

/**
 * A refusal the operation returns as its own message: the item is not
 * serialized, or the serial already exists.
 */
export class CustomerAssetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CustomerAssetError";
  }
}

/**
 * Resolve a legacy customer token to one explicitly reconciled Carbon account.
 * The two clients must be server-side clients for their respective projects;
 * the caller must never construct either one from request parameters.
 */
export async function resolveLegacyVisitCustomer(
  legacy: SupabaseClient,
  carbon: SupabaseClient<Database>,
  accessToken: string
) {
  if (!accessToken)
    return { ok: false as const, reason: "unauthorized" as const };
  const user = await legacy.auth.getUser(accessToken);
  if (user.error || !user.data.user) {
    return { ok: false as const, reason: "unauthorized" as const };
  }

  // No payload ID proves identity. A duplicate active legacy client is also
  // ambiguous, so read at most two and refuse unless there is exactly one.
  const clients = await legacy
    .from("clients")
    .select("id,empresa_id", { count: "exact" })
    .eq("auth_user_id", user.data.user.id)
    .eq("status", "active")
    .limit(2);
  if (clients.error || typeof clients.count !== "number")
    return { ok: false as const, reason: "unavailable" as const };
  if (clients.count !== 1 || clients.data?.length !== 1) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const legacyClient = clients.data[0];
  if (
    typeof legacyClient.id !== "string" ||
    typeof legacyClient.empresa_id !== "string"
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }

  const companies = await carbon
    .from("serviceVisitLegacyCustomer")
    .select("customerId,companyId")
    .eq("legacyCompanyId", legacyClient.empresa_id)
    .limit(2);
  if (companies.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (companies.data?.length !== 1) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const { companyId, customerId } = companies.data[0];
  const identities = await carbon
    .from("serviceVisitLegacyIdentity")
    .select("userId")
    .eq("companyId", companyId)
    .eq("customerId", customerId)
    .eq("legacyCompanyId", legacyClient.empresa_id)
    .eq("legacyUserId", user.data.user.id)
    .eq("legacyClientId", legacyClient.id)
    .limit(2);
  if (identities.error) {
    return { ok: false as const, reason: "unavailable" as const };
  }
  if (identities.data?.length !== 1) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const userId = identities.data[0].userId;
  const [account, customer, membership] = await Promise.all([
    carbon
      .from("customerAccount")
      .select("id,customerId")
      .eq("companyId", companyId)
      .eq("id", userId)
      .eq("customerId", customerId)
      .eq("active", true)
      .limit(2),
    carbon
      .from("customer")
      .select("id")
      .eq("companyId", companyId)
      .eq("id", customerId)
      .limit(2),
    carbon
      .from("userToCompany")
      .select("userId")
      .eq("companyId", companyId)
      .eq("userId", userId)
      .eq("role", "customer")
      .limit(2)
  ]);
  if (account.error || customer.error || membership.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (
    account.data?.length !== 1 ||
    customer.data?.length !== 1 ||
    membership.data?.length !== 1
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  return {
    ok: true as const,
    companyId,
    customerId: account.data[0].customerId,
    userId: account.data[0].id,
    legacyCompanyId: legacyClient.empresa_id,
    legacyClientId: legacyClient.id,
    legacyUserId: user.data.user.id
  };
}

// --- Customer assets ---------------------------------------------------------

const CUSTOMER_ASSET_COLUMNS =
  "id, trackedEntityId, itemId, customerId, customerLocationId, status, shippedDate, laborWarrantyEndDate, partsWarrantyEndDate, shipmentId, source, notes, createdAt, updatedAt, trackedEntity:trackedEntity!customerAsset_trackedEntityId_fkey!inner(id, readableId), item:item!customerAsset_itemId_fkey(id, readableIdWithRevision, name), customer:customer!customerAsset_customerId_fkey(id, name), customerLocation:customerLocation!customerAsset_customerLocationId_fkey(id, name), openServiceJobs:serviceJob!serviceJob_customerAssetId_fkey(count)" as const;

/**
 * The statuses a service job is closed in. A read that selects
 * `CUSTOMER_ASSET_COLUMNS` filters `openServiceJobs` on them, so the embedded
 * count is the asset's open jobs only.
 */
const CLOSED_SERVICE_JOB_STATUSES = '("Completed","Invoiced","Cancelled")';

/**
 * Lists the company's customer assets. Filters: customer, item, the
 * warranty status on `today` (the company's day, `YYYY-MM-DD`) and a serial
 * search.
 */
export async function getCustomerAssets(
  client: Client,
  companyId: string,
  args: GenericQueryFilters & {
    search: string | null;
    customerId?: string | null;
    itemId?: string | null;
    warrantyStatus?: WarrantyStatus | null;
    today: string;
  }
) {
  let query = client
    .from("customerAsset")
    .select(CUSTOMER_ASSET_COLUMNS, { count: LIST_COUNT })
    .eq("companyId", companyId)
    .not("openServiceJobs.status", "in", CLOSED_SERVICE_JOB_STATUSES);

  if (args.search) {
    query = query.ilike("trackedEntity.readableId", `%${args.search}%`);
  }
  if (args.customerId) query = query.eq("customerId", args.customerId);
  if (args.itemId) query = query.eq("itemId", args.itemId);

  const today = args.today;
  switch (args.warrantyStatus) {
    case "In warranty":
      query = query.gte("laborWarrantyEndDate", today);
      break;
    case "Labor ended":
      query = query
        .or(`laborWarrantyEndDate.is.null,laborWarrantyEndDate.lt.${today}`)
        .gte("partsWarrantyEndDate", today);
      break;
    case "Expired":
      query = query.or(
        `and(or(laborWarrantyEndDate.is.null,laborWarrantyEndDate.lt.${today}),or(partsWarrantyEndDate.is.null,partsWarrantyEndDate.lt.${today}))`
      );
      break;
  }

  query = setGenericQueryFilters(query, args, [
    { column: "createdAt", ascending: false }
  ]);
  return query;
}

/** One customer asset with its serial, item, customer, site and shipment. */
export async function getCustomerAsset(
  client: Client,
  customerAssetId: string,
  companyId: string
) {
  return client
    .from("customerAsset")
    .select(
      `${CUSTOMER_ASSET_COLUMNS}, shipment:shipment!customerAsset_shipmentId_fkey(id, shipmentId)`
    )
    .eq("id", customerAssetId)
    .eq("companyId", companyId)
    .not("openServiceJobs.status", "in", CLOSED_SERVICE_JOB_STATUSES)
    .single();
}

/**
 * The RMA lines that returned one customer asset, newest first, with the
 * RMA's number and status.
 */
export async function getSalesReturnLinesByAsset(
  client: Client,
  customerAssetId: string,
  companyId: string
) {
  return client
    .from("salesReturnOrderLine")
    .select(
      "id, returnType, problem, createdAt, salesReturnOrder:salesReturnOrder!salesReturnOrderLine_salesReturnOrderId_fkey(id, salesReturnOrderId, status)"
    )
    .eq("customerAssetId", customerAssetId)
    .eq("companyId", companyId)
    .order("createdAt", { ascending: false });
}

/**
 * Every customer asset of the company, for a picker: its serial, item,
 * owner and warranty end dates.
 */
export async function getCustomerAssetsList(client: Client, companyId: string) {
  return client
    .from("customerAsset")
    .select(
      "id, customerId, customerLocationId, laborWarrantyEndDate, partsWarrantyEndDate, trackedEntity:trackedEntity!customerAsset_trackedEntityId_fkey!inner(id, readableId), item:item!customerAsset_itemId_fkey(id, readableIdWithRevision, name)"
    )
    .eq("companyId", companyId)
    .order("createdAt", { ascending: false });
}

/**
 * Saves the fields a service manager edits on an asset: the site, the two
 * warranty end dates and the notes. A field left out keeps its value. A unit
 * is registered with `registerCustomerAsset` (`service.server.ts`); shipments
 * create the rest.
 */
export async function upsertCustomerAsset(
  client: Client,
  asset: z.infer<typeof customerAssetPatchValidator> & {
    companyId: string;
    updatedBy: string;
  }
) {
  return client
    .from("customerAsset")
    .update({
      ...(asset.customerLocationId !== undefined
        ? { customerLocationId: asset.customerLocationId }
        : {}),
      ...(asset.laborWarrantyEndDate !== undefined
        ? { laborWarrantyEndDate: asset.laborWarrantyEndDate }
        : {}),
      ...(asset.partsWarrantyEndDate !== undefined
        ? { partsWarrantyEndDate: asset.partsWarrantyEndDate }
        : {}),
      ...(asset.notes !== undefined ? { notes: asset.notes as Json } : {}),
      updatedBy: asset.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", asset.id)
    .eq("companyId", asset.companyId)
    .select("id")
    .single();
}

/** Saves an asset's notes, from the autosaved editor on its page. */
export async function updateCustomerAssetNotes(
  client: Client,
  asset: { id: string; notes: Json; companyId: string; updatedBy: string }
) {
  return client
    .from("customerAsset")
    .update({
      notes: asset.notes,
      updatedBy: asset.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", asset.id)
    .eq("companyId", asset.companyId)
    .select("id")
    .single();
}

/**
 * Registers a unit sold before Carbon, in one transaction: a `trackedEntity`
 * for the typed serial (Consumed, quantity 1, sourced from the item) and the
 * customer asset (source Manual). A serial Carbon already tracks for the
 * item is refused: it becomes an asset when it ships.
 */
export async function registerCustomerAsset(
  db: Kysely<KyselyDatabase>,
  args: z.infer<typeof customerAssetValidator> & {
    companyId: string;
    userId: string;
  }
): Promise<{ id: string }> {
  const { companyId, userId } = args;
  return db.transaction().execute(async (trx) => {
    const item = await trx
      .selectFrom("item")
      .select(["id", "itemTrackingType"])
      .where("id", "=", args.itemId)
      .where("companyId", "=", companyId)
      .executeTakeFirst();
    if (!item) throw new CustomerAssetError("The item was not found");
    if (item.itemTrackingType !== "Serial") {
      throw new CustomerAssetError("Only a serialized item can be an asset");
    }

    const existing = await trx
      .selectFrom("trackedEntity")
      .select("id")
      .where("companyId", "=", companyId)
      .where("itemId", "=", args.itemId)
      .where("readableId", "=", args.serialNumber)
      .executeTakeFirst();
    if (existing) {
      throw new CustomerAssetError(
        `Serial ${args.serialNumber} already exists for this item`
      );
    }

    const entity = await trx
      .insertInto("trackedEntity")
      .values({
        itemId: args.itemId,
        readableId: args.serialNumber,
        quantity: 1,
        status: "Consumed",
        sourceDocument: "Item",
        sourceDocumentId: args.itemId,
        companyId,
        createdBy: userId
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    return trx
      .insertInto("customerAsset")
      .values({
        trackedEntityId: entity.id,
        itemId: args.itemId,
        customerId: args.customerId,
        customerLocationId: args.customerLocationId ?? null,
        shippedDate: args.shippedDate ?? null,
        laborWarrantyEndDate: args.laborWarrantyEndDate ?? null,
        partsWarrantyEndDate: args.partsWarrantyEndDate ?? null,
        notes: args.notes ?? null,
        source: "Manual",
        companyId,
        createdBy: userId
      })
      .returning("id")
      .executeTakeFirstOrThrow();
  });
}

// --- Service jobs: reads -----------------------------------------------------

const SERVICE_JOB_LIST_COLUMNS =
  "*, customer:customer!serviceJob_customerId_fkey(id, name), customerAsset:customerAsset!serviceJob_customerAssetId_fkey(id, trackedEntity:trackedEntity!customerAsset_trackedEntityId_fkey(id, readableId)), item:item!serviceJob_itemId_fkey(id, readableIdWithRevision, name), assigneeUser:user!serviceJob_assignee_fkey(id, fullName, avatarUrl)" as const;

/** Lists the company's service jobs, with a search on the job number. */
export async function getServiceJobs(
  client: Client,
  companyId: string,
  args: GenericQueryFilters & { search: string | null }
) {
  let query = client
    .from("serviceJob")
    .select(SERVICE_JOB_LIST_COLUMNS, { count: LIST_COUNT })
    .eq("companyId", companyId);

  if (args.search) {
    query = query.ilike("serviceJobId", `%${args.search}%`);
  }

  query = setGenericQueryFilters(query, args, [
    { column: "createdAt", ascending: false }
  ]);
  return query;
}

/**
 * One service job with its customer, asset (and warranty), item, assignee, and
 * the RMA line it came from.
 */
export async function getServiceJob(client: Client, id: string) {
  return client
    .from("serviceJob")
    .select(
      "*, customer:customer!serviceJob_customerId_fkey(id, name), customerAsset:customerAsset!serviceJob_customerAssetId_fkey(id, status, laborWarrantyEndDate, partsWarrantyEndDate, trackedEntity:trackedEntity!customerAsset_trackedEntityId_fkey(id, readableId)), item:item!serviceJob_itemId_fkey(id, readableIdWithRevision, name), assigneeUser:user!serviceJob_assignee_fkey(id, fullName, avatarUrl), salesReturnOrderLine:salesReturnOrderLine!serviceJob_salesReturnOrderLineId_fkey(id, returnType, salesReturnOrder:salesReturnOrder!salesReturnOrderLine_salesReturnOrderId_fkey(id, salesReturnOrderId))"
    )
    .eq("id", id)
    .single();
}

/** A job's time entries, newest day first. */
export async function getServiceJobTime(client: Client, serviceJobId: string) {
  return client
    .from("serviceJobTime")
    .select(
      "*, employee:user!serviceJobTime_employeeId_fkey(id, fullName, avatarUrl)"
    )
    .eq("serviceJobId", serviceJobId)
    .order("entryDate", { ascending: false })
    .order("createdAt", { ascending: false });
}

/**
 * A job's parts and charges, in the order they were added. A charge paid by a
 * reimbursement or supplier invoice line carries that document's number.
 */
export async function getServiceJobItems(client: Client, serviceJobId: string) {
  return client
    .from("serviceJobItem")
    .select(
      "*, item:item!serviceJobItem_itemId_fkey(id, readableIdWithRevision, name, itemTrackingType), reimbursementLine:reimbursementLine!serviceJobItem_reimbursementLineId_fkey(id, reimbursement:reimbursement!reimbursementLine_reimbursementId_fkey(id, reimbursementId)), purchaseInvoiceLine:purchaseInvoiceLine!serviceJobItem_purchaseInvoiceLineId_fkey(id, purchaseInvoice:purchaseInvoice!purchaseInvoiceLines_invoiceId_fkey(id, invoiceId))"
    )
    .eq("serviceJobId", serviceJobId)
    .order("createdAt", { ascending: true });
}

/** A job's estimate lines, in sort order. */
export async function getServiceJobEstimateLines(
  client: Client,
  serviceJobId: string
) {
  return client
    .from("serviceJobEstimateLine")
    .select(
      "*, item:item!serviceJobEstimateLine_itemId_fkey(id, readableIdWithRevision, name, type)"
    )
    .eq("serviceJobId", serviceJobId)
    .order("sortOrder", { ascending: true })
    .order("createdAt", { ascending: true });
}

/**
 * The assignments scheduled from `startDate` to `endDate` (`YYYY-MM-DD`,
 * inclusive), with each job's number, status and customer. With a location,
 * only that location's jobs.
 */
export async function getServiceJobAssignmentsRange(
  client: Client,
  companyId: string,
  args: { startDate: string; endDate: string; locationId?: string | null }
) {
  return readAssignmentPages(() => {
    let query = client
      .from("serviceJobAssignment")
      .select(
        "*, serviceJob:serviceJob!serviceJobAssignment_serviceJobId_fkey!inner(id, serviceJobId, status, priority, locationId, customer:customer!serviceJob_customerId_fkey(id, name))",
        { count: "exact" }
      )
      .eq("companyId", companyId)
      .gte("scheduledDate", args.startDate)
      .lte("scheduledDate", args.endDate);

    if (args.locationId) {
      query = query.eq("serviceJob.locationId", args.locationId);
    }
    return query
      .order("scheduledDate", { ascending: true })
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true });
  });
}

/**
 * The location's open jobs (not Completed, Invoiced or Cancelled) that no one
 * is assigned to: the dispatch grid's backlog.
 */
export async function getServiceBacklog(
  client: Client,
  companyId: string,
  locationId: string
) {
  return client
    .from("serviceJob")
    .select(
      "id, serviceJobId, status, priority, coverage, workSite, dueDate, problem, customer:customer!serviceJob_customerId_fkey(id, name), serviceJobAssignment!serviceJobAssignment_serviceJobId_fkey(id)"
    )
    .eq("companyId", companyId)
    .eq("locationId", locationId)
    .not("status", "in", '("Completed","Invoiced","Cancelled")')
    .is("serviceJobAssignment", null)
    .order("dueDate", { ascending: true, nullsFirst: false })
    .order("createdAt", { ascending: true });
}

/** The service jobs of one customer asset, newest first. */
export async function getServiceJobsByAsset(
  client: Client,
  customerAssetId: string
) {
  return client
    .from("serviceJob")
    .select(
      "id, serviceJobId, status, coverage, workSite, problem, createdAt, completedAt"
    )
    .eq("customerAssetId", customerAssetId)
    .order("createdAt", { ascending: false });
}

// --- Service jobs: writes ----------------------------------------------------

export const SERVICE_JOB_LOCKED =
  "This job is closed. A Completed, Invoiced or Cancelled job cannot change.";

/**
 * The job, when it is this company's and not Completed, Invoiced or
 * Cancelled; else the refusal to return.
 */
export async function editableServiceJob(ctx: ServiceContext, jobId: string) {
  const job = await ctx.asCaller.supabase
    .from("serviceJob")
    .select(
      "id, status, coverage, billingMethod, estimateStatus, salesReturnOrderLineId, repairable, laborBillRate"
    )
    .eq("id", jobId)
    .eq("companyId", ctx.company.id)
    .maybeSingle();
  if (job.error) {
    return ctx.error("internal", "Failed to load the service job", job.error);
  }
  if (!job.data) return ctx.error("notFound", "Service job not found");
  if (isServiceJobLocked(job.data.status)) {
    return ctx.error("rule", SERVICE_JOB_LOCKED);
  }
  return job.data;
}

/**
 * The job, locked FOR UPDATE inside a posting's transaction. Throws when the
 * job is not the company's and, with `open`, when it is Completed, Invoiced
 * or Cancelled.
 */
export async function lockServiceJob(
  trx: Transaction<KyselyDatabase>,
  args: { serviceJobId: string; companyId: string; open?: boolean }
) {
  const job = await trx
    .selectFrom("serviceJob")
    .select([
      "id",
      "serviceJobId",
      "status",
      "coverage",
      "billingMethod",
      "estimateStatus",
      "salesReturnOrderLineId",
      "repairable",
      "locationId",
      "customerId",
      "customerLocationId",
      "fixedPrice",
      "laborBillRate"
    ])
    .where("id", "=", args.serviceJobId)
    .where("companyId", "=", args.companyId)
    .forUpdate()
    .executeTakeFirst();
  if (!job) throw new NotFoundError("Service job not found");
  if (args.open && isServiceJobLocked(job.status)) {
    throw new InvalidInputError(SERVICE_JOB_LOCKED);
  }
  return job;
}

/**
 * Inserts a job with the next `serviceJob` number, unless one is given. The
 * operation (`createServiceJob`) checks the ids and chooses the coverage. The
 * job's bill rate is the company's default (Settings → Service).
 */
export async function insertServiceJob(
  client: Client,
  input: {
    companyId: string;
    createdBy: string;
    serviceJobId?: string;
    status?: ServiceJobStatus;
    customerId: string;
    customerLocationId?: string | null;
    customerContactId?: string | null;
    customerAssetId?: string | null;
    itemId?: string | null;
    trackedEntityId?: string | null;
    locationId: string;
    salesReturnOrderLineId?: string | null;
    workSite: ServiceWorkSite;
    coverage: ServiceCoverage;
    billingMethod: ServiceBillingMethod;
    priority: ServiceJobPriority;
    assignee?: string | null;
    dueDate?: string | null;
    /** A TipTap document; text from a short field goes through `textToRichTextDoc`. */
    problem?: Json | null;
  }
): Promise<{
  data: { id: string; serviceJobId: string } | null;
  error: PostgrestError | null;
}> {
  let serviceJobId: string;
  if (input.serviceJobId) {
    serviceJobId = input.serviceJobId;
  } else {
    const seq = await client.rpc("get_next_sequence", {
      sequence_name: "serviceJob",
      company_id: input.companyId
    });
    if (seq.error || !seq.data) {
      return {
        data: null,
        error:
          seq.error ??
          ({
            message: "Failed to generate serviceJob sequence"
          } as PostgrestError)
      };
    }
    serviceJobId = seq.data;
  }

  const settings = await client
    .from("companySettings")
    .select("serviceLaborBillRate")
    .eq("id", input.companyId)
    .maybeSingle();
  if (settings.error) return { data: null, error: settings.error };

  return client
    .from("serviceJob")
    .insert({
      serviceJobId,
      status: input.status ?? "Open",
      customerId: input.customerId,
      customerLocationId: input.customerLocationId ?? null,
      customerContactId: input.customerContactId ?? null,
      customerAssetId: input.customerAssetId ?? null,
      itemId: input.itemId ?? null,
      trackedEntityId: input.trackedEntityId ?? null,
      locationId: input.locationId,
      salesReturnOrderLineId: input.salesReturnOrderLineId ?? null,
      workSite: input.workSite,
      coverage: input.coverage,
      billingMethod: input.billingMethod,
      priority: input.priority,
      laborBillRate: settings.data?.serviceLaborBillRate ?? null,
      assignee: input.assignee ?? null,
      dueDate: input.dueDate ?? null,
      problem: input.problem ?? null,
      companyId: input.companyId,
      createdBy: input.createdBy,
      updatedBy: input.createdBy
    })
    .select("id, serviceJobId")
    .single();
}

/**
 * A job's problem as the TipTap document the column holds. The editor posts
 * its document as JSON; a caller that sends plain text gets it as
 * paragraphs. An empty document is null, so "no problem described" reads
 * the same however the job was opened.
 */
export function problemDocument(value: string | null | undefined): Json | null {
  if (!value?.trim()) return null;
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(value);
  } catch {
    // Plain text, below.
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return textToRichTextDoc(value) as Json | null;
  }
  return richTextToPlainText(parsed) || documentHasImages(parsed)
    ? (parsed as Json)
    : null;
}

/** Refuses unless `employeeId` is an active employee of the company. */
export async function refuseUnlessEmployee(
  ctx: ServiceContext,
  employeeId: string
) {
  const active = await isActiveCompanyEmployee(
    ctx.asSystem.supabase,
    ctx.company.id,
    employeeId
  );
  return active
    ? null
    : ctx.error("rule", "Choose an employee of this company");
}

/**
 * Refuses unless `itemId` is a Service item of the company, as a charge
 * needs. `what` names it in the message.
 */
export async function refuseUnlessServiceItem(
  ctx: ServiceContext,
  itemId: string,
  what: string
) {
  const item = await ctx.asSystem.supabase
    .from("item")
    .select("id, type")
    .eq("id", itemId)
    .eq("companyId", ctx.company.id)
    .maybeSingle();
  if (item.error) {
    return ctx.error("internal", "Failed to load the item", item.error);
  }
  if (!item.data) return ctx.error("notFound", "Item not found");
  if (item.data.type !== "Service") {
    return ctx.error("rule", `${what} must be a Service item`);
  }
  return null;
}

/** Refused when a time entry needs the company's cost rate and none is set. */
export const SERVICE_LABOR_COST_RATE_MISSING =
  "Set the labor cost rate in Settings → Service.";

/**
 * Refuses a time write while the company has no labor cost rate
 * (Settings → Service): the entry's cost could not post.
 */
export async function refuseWithoutLaborCostRate(ctx: ServiceContext) {
  const settings = await ctx.asSystem.supabase
    .from("companySettings")
    .select("serviceLaborCostRate, postingLocked")
    .eq("id", ctx.company.id)
    .maybeSingle();
  if (settings.error) {
    return ctx.error(
      "internal",
      "Failed to load the company settings",
      settings.error
    );
  }
  // A locked company costs the time later: no rate is needed now.
  if (settings.data?.postingLocked === true) return null;
  if (
    settings.data?.serviceLaborCostRate === null ||
    settings.data?.serviceLaborCostRate === undefined
  ) {
    return ctx.error("rule", SERVICE_LABOR_COST_RATE_MISSING);
  }
  return null;
}

/**
 * The customer asset a job is about, when it is the company's: its unit (item
 * and serial), its owner and its warranty dates.
 */
export async function companyCustomerAsset(
  ctx: ServiceContext,
  customerAssetId: string
) {
  const asset = await ctx.asSystem.supabase
    .from("customerAsset")
    .select(
      "id, customerId, itemId, trackedEntityId, laborWarrantyEndDate, partsWarrantyEndDate"
    )
    .eq("id", customerAssetId)
    .eq("companyId", ctx.company.id)
    .maybeSingle();
  if (asset.error) {
    return ctx.error("internal", "Failed to load the asset", asset.error);
  }
  if (!asset.data) return ctx.error("notFound", "Customer asset not found");
  return asset.data;
}

/** The header columns `updateServiceJob` may write. */
export type ServiceJobHeaderUpdate = Partial<
  Pick<
    Database["public"]["Tables"]["serviceJob"]["Update"],
    | "customerId"
    | "customerLocationId"
    | "customerContactId"
    | "customerAssetId"
    | "itemId"
    | "trackedEntityId"
    | "locationId"
    | "workSite"
    | "billingMethod"
    | "laborBillRate"
    | "fixedPrice"
    | "priority"
    | "assignee"
    | "dueDate"
    | "problem"
    | "findings"
    | "resolution"
    | "repairable"
  >
>;

/**
 * Writes header fields on one or more jobs. Not the status, the coverage or
 * the posting columns: those have their own operations.
 */
export async function updateServiceJob(
  client: Client,
  args: {
    ids: string[];
    companyId: string;
    updatedBy: string;
    values: ServiceJobHeaderUpdate;
  }
) {
  return client
    .from("serviceJob")
    .update({
      ...args.values,
      updatedBy: args.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .in("id", args.ids)
    .eq("companyId", args.companyId)
    .select("id");
}

/**
 * Sets the bill rate on one or more jobs and, in the same transaction, the
 * unit price of their Labor estimate lines (the lines with no item).
 */
export async function updateServiceJobLaborBillRate(
  db: Kysely<KyselyDatabase>,
  args: {
    ids: string[];
    companyId: string;
    updatedBy: string;
    laborBillRate: number | null;
  }
) {
  const updatedAt = datetime.timestamp();
  await db.transaction().execute(async (trx) => {
    await trx
      .updateTable("serviceJob")
      .set({
        laborBillRate: args.laborBillRate,
        updatedBy: args.updatedBy,
        updatedAt
      })
      .where("id", "in", args.ids)
      .where("companyId", "=", args.companyId)
      .execute();
    if (args.laborBillRate === null) return;
    await trx
      .updateTable("serviceJobEstimateLine")
      .set({
        unitPrice: args.laborBillRate,
        updatedBy: args.updatedBy,
        updatedAt
      })
      .where("serviceJobId", "in", args.ids)
      .where("companyId", "=", args.companyId)
      .where("itemId", "is", null)
      .execute();
  });
}

/** Refused when the bill rate changes after the customer saw the estimate. */
export const SERVICE_JOB_BILL_RATE_LOCKED =
  "The bill rate is locked: the estimate was sent to the customer.";

/**
 * The refusal a header field change gets from the jobs it would change, else
 * null. A customer location, contact or asset must be each job's customer's.
 * A job from a return or on an asset keeps its customer. A job with a Part
 * line keeps its location: the parts were issued from it. The bill rate is
 * locked once the estimate is Sent or Accepted, and only a Fixed Price job
 * takes a fixed price.
 */
export async function serviceJobFieldRefusal(
  ctx: ServiceContext,
  jobs: {
    id: string;
    customerId: string;
    salesReturnOrderLineId: string | null;
    customerAssetId: string | null;
    estimateStatus: ServiceEstimateStatus | null;
    billingMethod: ServiceBillingMethod;
  }[],
  field: (typeof serviceJobUpdateFields)[number],
  value: string | null | undefined
): Promise<CarbonError | null> {
  const text = value?.trim() ? value : null;
  const customerIds = [...new Set(jobs.map((job) => job.customerId))];

  switch (field) {
    case "customerId":
      if (
        jobs.some(
          (job) =>
            job.customerId !== text &&
            (job.salesReturnOrderLineId || job.customerAssetId)
        )
      ) {
        return ctx.error(
          "rule",
          "A job from a return or on a customer asset keeps its customer."
        );
      }
      return null;
    case "customerLocationId":
    case "customerContactId": {
      if (!text) return null;
      const table =
        field === "customerLocationId" ? "customerLocation" : "customerContact";
      for (const customerId of customerIds) {
        const refused = await refuseUnlessOwned(ctx, table, {
          id: text,
          customerId
        });
        if (refused) return refused;
      }
      return null;
    }
    case "customerAssetId": {
      if (!text) return null;
      const asset = await companyCustomerAsset(ctx, text);
      if (asset instanceof Error) return asset;
      if (customerIds.some((customerId) => customerId !== asset.customerId)) {
        return ctx.error("rule", "The asset belongs to another customer");
      }
      return null;
    }
    case "locationId": {
      const parts = await ctx.asSystem.supabase
        .from("serviceJobItem")
        .select("id", { count: "exact", head: true })
        .in(
          "serviceJobId",
          jobs.map((job) => job.id)
        )
        .eq("companyId", ctx.company.id)
        .eq("lineType", "Part");
      if (parts.error) {
        return ctx.error(
          "internal",
          "Failed to load the job's parts",
          parts.error
        );
      }
      if ((parts.count ?? 0) > 0) {
        return ctx.error(
          "rule",
          "Return the issued parts before changing the job's location."
        );
      }
      return null;
    }
    case "laborBillRate":
      return jobs.some(
        (job) =>
          job.estimateStatus === "Sent" || job.estimateStatus === "Accepted"
      )
        ? ctx.error("rule", SERVICE_JOB_BILL_RATE_LOCKED)
        : null;
    case "fixedPrice":
      return jobs.some((job) => job.billingMethod !== "Fixed Price")
        ? ctx.error("rule", "Only a Fixed Price job has a fixed price.")
        : null;
    default:
      return null;
  }
}

const REQUIRED_FIELD_LABELS: Partial<
  Record<(typeof serviceJobUpdateFields)[number], string>
> = {
  customerId: "Customer",
  locationId: "Location",
  workSite: "Work site",
  billingMethod: "Billing method",
  priority: "Priority"
};

/**
 * The columns one header field sets, from the text a form sent, after the
 * checks that field needs: an id must be the company's, an enum one of its
 * values, a date `YYYY-MM-DD`. An empty value clears the field, except a
 * required one. An asset also sets the job's item and serial.
 */
export async function serviceJobFieldValues(
  ctx: ServiceContext,
  field: (typeof serviceJobUpdateFields)[number],
  value: string | null | undefined
): Promise<ServiceJobHeaderUpdate | CarbonError> {
  const text = value?.trim() ? value : null;
  const required = REQUIRED_FIELD_LABELS[field];
  if (required && !text) {
    return ctx.error("validation", `${required} is required`);
  }
  const refuseUnlessOneOf = (values: readonly string[]) =>
    text && !values.includes(text)
      ? ctx.error("validation", `${required ?? field} is not valid`)
      : null;

  switch (field) {
    case "customerId": {
      const refused = await refuseUnlessOwned(ctx, "customer", { id: text! });
      return refused ?? { customerId: text! };
    }
    case "locationId": {
      const refused = await refuseUnlessOwned(ctx, "location", { id: text! });
      return refused ?? { locationId: text! };
    }
    case "customerLocationId": {
      const refused = text
        ? await refuseUnlessOwned(ctx, "customerLocation", { id: text })
        : null;
      return refused ?? { customerLocationId: text };
    }
    case "customerContactId": {
      const refused = text
        ? await refuseUnlessOwned(ctx, "customerContact", { id: text })
        : null;
      return refused ?? { customerContactId: text };
    }
    case "customerAssetId": {
      if (!text) {
        return { customerAssetId: null, itemId: null, trackedEntityId: null };
      }
      const asset = await companyCustomerAsset(ctx, text);
      if (asset instanceof Error) return asset;
      return {
        customerAssetId: asset.id,
        itemId: asset.itemId,
        trackedEntityId: asset.trackedEntityId
      };
    }
    case "assignee": {
      const refused = text ? await refuseUnlessEmployee(ctx, text) : null;
      return refused ?? { assignee: text };
    }
    case "workSite":
      return (
        refuseUnlessOneOf(serviceWorkSites) ?? {
          workSite: text as ServiceWorkSite
        }
      );
    case "billingMethod":
      return (
        refuseUnlessOneOf(serviceBillingMethods) ?? {
          billingMethod: text as ServiceBillingMethod
        }
      );
    case "priority":
      return (
        refuseUnlessOneOf(serviceJobPriorities) ?? {
          priority: text as ServiceJobPriority
        }
      );
    case "dueDate":
      return text && !/^\d{4}-\d{2}-\d{2}$/.test(text)
        ? ctx.error("validation", "Enter a date")
        : { dueDate: text };
    case "laborBillRate":
    case "fixedPrice": {
      if (text === null) {
        return field === "laborBillRate"
          ? { laborBillRate: null }
          : { fixedPrice: null };
      }
      const amount = Number(text);
      if (!Number.isFinite(amount) || amount < 0) {
        return ctx.error(
          "validation",
          field === "laborBillRate"
            ? "The bill rate must be a number of 0 or more"
            : "The fixed price must be a number of 0 or more"
        );
      }
      return field === "laborBillRate"
        ? { laborBillRate: round(amount) }
        : { fixedPrice: round(amount) };
    }
    case "problem":
      return { problem: problemDocument(text) };
    case "findings":
    case "resolution": {
      let document: Json = null;
      if (text) {
        try {
          document = JSON.parse(text) as Json;
        } catch {
          return ctx.error("validation", "The notes are not valid");
        }
      }
      return field === "findings"
        ? { findings: document }
        : { resolution: document };
    }
    case "repairable":
      if (text === null) return { repairable: null };
      if (text === "true" || text === "false") {
        return { repairable: text === "true" };
      }
      return ctx.error("validation", "Repairable must be true or false");
  }
}

type EstimateLineInput = Omit<
  z.infer<typeof serviceJobEstimateLineValidator>,
  "id" | "unitPrice"
> & { unitPrice: number };

/**
 * Adds an estimate line (`createdBy`) or saves one (`id`). A line with no
 * item is a Labor line.
 */
export async function upsertServiceJobEstimateLine(
  client: Client,
  line:
    | (EstimateLineInput & { companyId: string; createdBy: string })
    | (EstimateLineInput & {
        id: string;
        companyId: string;
        updatedBy: string;
      })
) {
  const values = {
    itemId: line.itemId ?? null,
    description: line.description ?? null,
    quantity: line.quantity,
    unitPrice: line.unitPrice
  };
  if ("createdBy" in line) {
    return client
      .from("serviceJobEstimateLine")
      .insert({
        ...values,
        serviceJobId: line.serviceJobId,
        companyId: line.companyId,
        createdBy: line.createdBy
      })
      .select("id")
      .single();
  }
  return client
    .from("serviceJobEstimateLine")
    .update({
      ...values,
      updatedBy: line.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", line.id)
    .eq("serviceJobId", line.serviceJobId)
    .eq("companyId", line.companyId)
    .select("id")
    .single();
}

export async function deleteServiceJobEstimateLine(
  client: Client,
  args: { id: string; serviceJobId: string; companyId: string }
) {
  return client
    .from("serviceJobEstimateLine")
    .delete()
    .eq("id", args.id)
    .eq("serviceJobId", args.serviceJobId)
    .eq("companyId", args.companyId)
    .select("id")
    .single();
}

type TimeInput = Omit<z.infer<typeof serviceJobTimeValidator>, "id">;

/** Adds a time entry (`createdBy`) or saves one (`id`). */
export async function upsertServiceJobTime(
  client: Client,
  time:
    | (TimeInput & { companyId: string; createdBy: string })
    | (TimeInput & { id: string; companyId: string; updatedBy: string })
) {
  const values = {
    employeeId: time.employeeId,
    entryDate: time.entryDate,
    hours: time.hours,
    billable: time.billable,
    note: time.note ?? null
  };
  if ("createdBy" in time) {
    return client
      .from("serviceJobTime")
      .insert({
        ...values,
        serviceJobId: time.serviceJobId,
        companyId: time.companyId,
        createdBy: time.createdBy
      })
      .select("id")
      .single();
  }
  return client
    .from("serviceJobTime")
    .update({
      ...values,
      updatedBy: time.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", time.id)
    .eq("serviceJobId", time.serviceJobId)
    .eq("companyId", time.companyId)
    .select("id")
    .single();
}

export async function deleteServiceJobTime(
  client: Client,
  args: { id: string; serviceJobId: string; companyId: string }
) {
  return client
    .from("serviceJobTime")
    .delete()
    .eq("id", args.id)
    .eq("serviceJobId", args.serviceJobId)
    .eq("companyId", args.companyId)
    .select("id")
    .single();
}

/**
 * Stops every clock still running on a job, in one statement: its end time
 * is now, its hours the time since it started (never negative, at the
 * internal scale), and its day the company's day it started on, as the MES
 * `stopServiceClock` computes them with `clockHours` and
 * `datetime.businessDay`. Returns the ids of the entries it stopped. The
 * caller posts their cost.
 */
export async function stopServiceJobClocks(
  db: Kysely<KyselyDatabase>,
  args: { serviceJobId: string; companyId: string; updatedBy: string }
): Promise<string[]> {
  const timeZone = await getCompanyTimeZone(db, args.companyId);
  const endTime = datetime.timestamp();
  const stopped = await db
    .updateTable("serviceJobTime")
    .set({
      endTime,
      hours: sql<number>`GREATEST(0, ROUND((EXTRACT(EPOCH FROM (${endTime}::timestamptz - "startTime")) / 3600)::numeric, 5))`,
      entryDate: sql<string>`("startTime" AT TIME ZONE ${timeZone})::date`,
      updatedBy: args.updatedBy,
      updatedAt: endTime
    })
    .where("serviceJobId", "=", args.serviceJobId)
    .where("companyId", "=", args.companyId)
    .where("startTime", "is not", null)
    .where("endTime", "is", null)
    .returning("id")
    .execute();
  return stopped.map((row) => row.id);
}

export const SERVICE_DAY_HAS_CLOCK_TIME =
  "This day has clock time on the job. Edit it on the job.";

/**
 * My Time: sets an employee's total hours on a job for one day. The
 * difference from the day's clock entries goes to the day's one manual entry
 * (no clock): saved, added, or removed at 0. Then the job's time cost is
 * reconciled in the same transaction (`reconcileServiceJobTime`). A total
 * below the clock entries writes nothing (`saved: false`) and comes back as
 * `warning`. Locks the job FOR UPDATE and refuses a Completed, Invoiced or
 * Cancelled one. Any employee may log time on any open job, as on the MES
 * clock: the assignee owns the job, but more than one person works on it.
 */
export async function setServiceJobDayHours(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    userId: string;
    employeeId: string;
    serviceJobId: string;
    entryDate: string;
    hours: number;
  }
): Promise<{ saved: boolean; warning: string | null }> {
  return db.transaction().execute(async (trx) => {
    const job = await lockServiceJob(trx, {
      serviceJobId: args.serviceJobId,
      companyId: args.companyId,
      open: true
    });

    const dayEntries = await trx
      .selectFrom("serviceJobTime")
      .select(["id", "hours", "startTime"])
      .where("serviceJobId", "=", job.id)
      .where("companyId", "=", args.companyId)
      .where("employeeId", "=", args.employeeId)
      .where("entryDate", "=", args.entryDate)
      .orderBy("createdAt")
      .orderBy("id")
      .execute();
    const entries = dayEntries.map((entry) => ({
      id: entry.id,
      hours: Number(entry.hours),
      startTime: entry.startTime ? String(entry.startTime) : null
    }));

    const manual = manualHoursForDay(entries, args.hours);
    if (manual === null) {
      return { saved: false, warning: SERVICE_DAY_HAS_CLOCK_TIME };
    }
    const manualEntries = entries.filter((entry) => !entry.startTime);
    if (manualEntries.length > 1) {
      throw new InvalidInputError(
        "This day has more than one entry on the job. Edit it on the job."
      );
    }
    const existing = manualEntries[0];

    if (manual === 0) {
      if (existing) {
        await trx
          .deleteFrom("serviceJobTime")
          .where("id", "=", existing.id)
          .where("companyId", "=", args.companyId)
          .execute();
      }
    } else if (existing) {
      await trx
        .updateTable("serviceJobTime")
        .set({
          hours: manual,
          updatedBy: args.userId,
          updatedAt: datetime.timestamp()
        })
        .where("id", "=", existing.id)
        .where("companyId", "=", args.companyId)
        .execute();
    } else {
      await trx
        .insertInto("serviceJobTime")
        .values({
          companyId: args.companyId,
          serviceJobId: job.id,
          employeeId: args.employeeId,
          entryDate: args.entryDate,
          hours: manual,
          billable: job.coverage === "Billable",
          createdBy: args.userId
        })
        .execute();
    }

    await reconcileServiceJobTime(trx, {
      companyId: args.companyId,
      serviceJobId: job.id,
      userId: args.userId
    });
    return { saved: true, warning: null };
  });
}

type ChargeInput = Omit<
  z.infer<typeof serviceJobItemValidator>,
  "id" | "reimbursementLineId" | "purchaseInvoiceLineId"
> & {
  /** Base currency, from the linked cost line (`chargeCost`); 0 with no link. */
  unitCost: number;
  reimbursementLineId: string | null;
  purchaseInvoiceLineId: string | null;
};

/**
 * Adds a Charge line (`createdBy`) or saves one (`id`). A Part line is
 * written by the `issue` posting, never here, so an update matches Charge
 * lines only.
 */
export async function upsertServiceJobItem(
  client: Client,
  charge:
    | (ChargeInput & { companyId: string; createdBy: string })
    | (ChargeInput & { id: string; companyId: string; updatedBy: string })
) {
  const values = {
    itemId: charge.itemId,
    description: charge.description ?? null,
    quantity: charge.quantity,
    unitOfMeasureCode: charge.unitOfMeasureCode ?? null,
    unitPrice: charge.unitPrice,
    billable: charge.billable,
    unitCost: charge.unitCost,
    reimbursementLineId: charge.reimbursementLineId,
    purchaseInvoiceLineId: charge.purchaseInvoiceLineId
  };
  if ("createdBy" in charge) {
    return client
      .from("serviceJobItem")
      .insert({
        ...values,
        lineType: "Charge",
        serviceJobId: charge.serviceJobId,
        companyId: charge.companyId,
        createdBy: charge.createdBy
      })
      .select("id")
      .single();
  }
  return client
    .from("serviceJobItem")
    .update({
      ...values,
      updatedBy: charge.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", charge.id)
    .eq("serviceJobId", charge.serviceJobId)
    .eq("companyId", charge.companyId)
    .eq("lineType", "Charge")
    .select("id")
    .single();
}

/** Deletes a Charge line. A Part goes back to stock through `issue`. */
export async function deleteServiceJobItem(
  client: Client,
  args: { id: string; serviceJobId: string; companyId: string }
) {
  return client
    .from("serviceJobItem")
    .delete()
    .eq("id", args.id)
    .eq("serviceJobId", args.serviceJobId)
    .eq("companyId", args.companyId)
    .eq("lineType", "Charge")
    .select("id")
    .single();
}

// --- A charge's paid cost ----------------------------------------------------
// A hotel or a part bought on site is a real cost. The reimbursement or
// supplier invoice that paid it posts the journal, so the job only stores
// the link and the cost; it posts nothing for it.

/** What paid a charge's cost: an employee's reimbursement or a supplier invoice. */
export type CostLineSource = "reimbursement" | "purchaseInvoice";

/** A posted line a charge's cost can be linked to. */
export type LinkableCostLine = {
  source: CostLineSource;
  id: string;
  /** The reimbursement's or the purchase invoice's id. */
  documentId: string;
  /** Its number: `reimbursementId` or `invoiceId`. */
  documentReadableId: string;
  description: string | null;
  /** In base currency: what the line posted. */
  amount: number;
  /** The account the line posted to. */
  accountId: string | null;
  accountName: string | null;
  accountNumber: string | null;
};

/** How many recent lines of each source the charge form lists. */
export const LINKABLE_COST_LINE_LIMIT = 100;

/** A purchase invoice in one of these has posted no journal. */
const UNPOSTED_PURCHASE_INVOICE_STATUSES = '("Draft","Pending","Voided")';

type CostLineResult<T> =
  | { data: T; error: null }
  | { data: null; error: PostgrestError };

/**
 * Lines of Posted reimbursements, newest first. A Draft reimbursement
 * rewrites its lines on every save, which would drop the link, and has posted
 * nothing yet.
 */
async function reimbursementCostLines(
  client: Client,
  companyId: string,
  args: { ids?: string[]; employeeId?: string; limit: number }
): Promise<CostLineResult<LinkableCostLine[]>> {
  let query = client
    .from("reimbursementLine")
    .select(
      "id, description, amount, accountId, account:account!reimbursementLine_accountId_fkey(name, number), reimbursement:reimbursement!reimbursementLine_reimbursementId_fkey!inner(id, reimbursementId, exchangeRate, status, employeeId)"
    )
    .eq("companyId", companyId)
    .eq("reimbursement.status", "Posted");
  if (args.ids) query = query.in("id", args.ids);
  if (args.employeeId) {
    query = query.eq("reimbursement.employeeId", args.employeeId);
  }
  const result = await query
    .order("createdAt", { ascending: false })
    .limit(args.limit);
  if (result.error) return { data: null, error: result.error };
  return {
    data: result.data.map((row) => ({
      source: "reimbursement" as const,
      id: row.id,
      documentId: row.reimbursement.id,
      documentReadableId: row.reimbursement.reimbursementId,
      description: row.description,
      // The reimbursement posts its lines converted the same way.
      amount: toBaseAmount(
        Number(row.amount),
        Number(row.reimbursement.exchangeRate)
      ),
      accountId: row.accountId,
      accountName: row.account?.name ?? null,
      accountNumber: row.account?.number ?? null
    })),
    error: null
  };
}

/**
 * Lines of posted purchase invoices that post to an account, newest first. A
 * line with no account (a part received into stock) gets its cost to a job
 * when the part is issued, not through a charge.
 */
async function purchaseInvoiceCostLines(
  client: Client,
  companyId: string,
  args: { ids?: string[]; supplierId?: string; limit: number }
): Promise<CostLineResult<LinkableCostLine[]>> {
  let query = client
    .from("purchaseInvoiceLine")
    .select(
      "id, description, totalAmount, accountId, account:account!purchaseInvoiceLine_accountId_fkey(name, number), purchaseInvoice:purchaseInvoice!purchaseInvoiceLines_invoiceId_fkey!inner(id, invoiceId, status, supplierId)"
    )
    .eq("companyId", companyId)
    .not("accountId", "is", null)
    .neq("invoiceLineType", "Comment")
    .not("purchaseInvoice.status", "in", UNPOSTED_PURCHASE_INVOICE_STATUSES);
  if (args.ids) query = query.in("id", args.ids);
  if (args.supplierId) {
    query = query.eq("purchaseInvoice.supplierId", args.supplierId);
  }
  const result = await query
    .order("createdAt", { ascending: false })
    .limit(args.limit);
  if (result.error) return { data: null, error: result.error };
  return {
    data: result.data.map((row) => ({
      source: "purchaseInvoice" as const,
      id: row.id,
      documentId: row.purchaseInvoice.id,
      documentReadableId: row.purchaseInvoice.invoiceId,
      description: row.description,
      // Base currency: the line's price, freight and tax, as it posted.
      amount: Number(row.totalAmount ?? 0),
      accountId: row.accountId,
      accountName: row.account?.name ?? null,
      accountNumber: row.account?.number ?? null
    })),
    error: null
  };
}

/** One posted cost line, or null when the company has no such posted line. */
export async function getCostLine(
  client: Client,
  companyId: string,
  link: { reimbursementLineId?: string; purchaseInvoiceLineId?: string }
): Promise<CostLineResult<LinkableCostLine | null>> {
  const result = link.reimbursementLineId
    ? await reimbursementCostLines(client, companyId, {
        ids: [link.reimbursementLineId],
        limit: 1
      })
    : link.purchaseInvoiceLineId
      ? await purchaseInvoiceCostLines(client, companyId, {
          ids: [link.purchaseInvoiceLineId],
          limit: 1
        })
      : { data: [], error: null };
  if (result.error) return result;
  return { data: result.data[0] ?? null, error: null };
}

/**
 * The charges, other than `exceptItemId`, that the lines already pay, with
 * their job's number. One read per source.
 */
async function chargesPaidBy(
  client: Client,
  companyId: string,
  lines: Pick<LinkableCostLine, "source" | "id">[],
  exceptItemId?: string
): Promise<
  CostLineResult<
    { lineId: string; itemId: string; serviceJobId: string | null }[]
  >
> {
  const ids = (source: CostLineSource) =>
    lines.filter((line) => line.source === source).map((line) => line.id);
  const read = (
    column: "reimbursementLineId" | "purchaseInvoiceLineId",
    lineIds: string[]
  ) =>
    lineIds.length === 0
      ? Promise.resolve({ data: [], error: null })
      : client
          .from("serviceJobItem")
          .select(
            "id, reimbursementLineId, purchaseInvoiceLineId, serviceJob:serviceJob!serviceJobItem_serviceJobId_fkey(serviceJobId)"
          )
          .eq("companyId", companyId)
          .in(column, lineIds);
  const [reimbursed, invoiced] = await Promise.all([
    read("reimbursementLineId", ids("reimbursement")),
    read("purchaseInvoiceLineId", ids("purchaseInvoice"))
  ]);
  if (reimbursed.error) return { data: null, error: reimbursed.error };
  if (invoiced.error) return { data: null, error: invoiced.error };
  return {
    data: [...(reimbursed.data ?? []), ...(invoiced.data ?? [])]
      .filter((row) => row.id !== exceptItemId)
      .map((row) => ({
        lineId: (row.reimbursementLineId ?? row.purchaseInvoiceLineId)!,
        itemId: row.id,
        serviceJobId: row.serviceJob?.serviceJobId ?? null
      })),
    error: null
  };
}

/**
 * The posted reimbursement and supplier invoice lines a charge's cost can be
 * linked to: the newest `limit` of each source, less the lines that already
 * pay another charge. The line `serviceJobItemId` is linked to is always
 * listed.
 */
export async function getLinkableCostLines(
  client: Client,
  companyId: string,
  args: {
    serviceJobItemId?: string;
    employeeId?: string;
    supplierId?: string;
    limit?: number;
  }
): Promise<CostLineResult<LinkableCostLine[]>> {
  const limit = args.limit ?? LINKABLE_COST_LINE_LIMIT;
  const [reimbursements, invoices, current] = await Promise.all([
    reimbursementCostLines(client, companyId, {
      employeeId: args.employeeId,
      limit
    }),
    purchaseInvoiceCostLines(client, companyId, {
      supplierId: args.supplierId,
      limit
    }),
    args.serviceJobItemId
      ? client
          .from("serviceJobItem")
          .select("reimbursementLineId, purchaseInvoiceLineId")
          .eq("id", args.serviceJobItemId)
          .eq("companyId", companyId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null })
  ]);
  if (reimbursements.error) return reimbursements;
  if (invoices.error) return invoices;
  if (current.error) return { data: null, error: current.error };

  const lines = [...reimbursements.data, ...invoices.data];
  const currentLink = current.data;
  if (
    currentLink &&
    (currentLink.reimbursementLineId || currentLink.purchaseInvoiceLineId) &&
    !lines.some(
      (line) =>
        line.id === currentLink.reimbursementLineId ||
        line.id === currentLink.purchaseInvoiceLineId
    )
  ) {
    const linked = await getCostLine(client, companyId, {
      reimbursementLineId: currentLink.reimbursementLineId ?? undefined,
      purchaseInvoiceLineId: currentLink.purchaseInvoiceLineId ?? undefined
    });
    if (linked.error) return linked;
    if (linked.data) lines.unshift(linked.data);
  }

  const paid = await chargesPaidBy(
    client,
    companyId,
    lines,
    args.serviceJobItemId
  );
  if (paid.error) return paid;
  const taken = new Set(paid.data.map((row) => row.lineId));
  return { data: lines.filter((line) => !taken.has(line.id)), error: null };
}

/**
 * The account a job's cost goes to, for the charge form's warning: Warranty
 * expense for Warranty work, else cost of service, falling back to Cost of
 * Goods Sold. Null when the company has not set it.
 */
export async function getServiceJobCoverageAccount(
  client: Client,
  companyId: string,
  serviceJobId: string
) {
  const [job, defaults] = await Promise.all([
    client
      .from("serviceJob")
      .select("coverage")
      .eq("id", serviceJobId)
      .eq("companyId", companyId)
      .maybeSingle(),
    client
      .from("accountDefault")
      .select(
        "costOfServiceAccount, costOfGoodsSoldAccount, warrantyExpenseAccount"
      )
      .eq("companyId", companyId)
      .maybeSingle()
  ]);
  if (job.error) return { data: null, error: job.error };
  if (defaults.error) return { data: null, error: defaults.error };
  if (!job.data || !defaults.data) return { data: null, error: null };

  const accountId =
    coverageAccountRole(job.data.coverage) === "warrantyExpenseAccount"
      ? defaults.data.warrantyExpenseAccount
      : (defaults.data.costOfServiceAccount ??
        defaults.data.costOfGoodsSoldAccount);
  if (!accountId) return { data: null, error: null };
  return client
    .from("account")
    .select("id, name, number")
    .eq("id", accountId)
    .maybeSingle();
}

export const CHARGE_COST_LINE_TAKEN = "This line already pays another charge";

/**
 * Whether a charge's write failed on the one-line-one-charge unique indexes
 * (`serviceJobItem_reimbursementLineId_key`,
 * `serviceJobItem_purchaseInvoiceLineId_key`): another save linked the line
 * after `chargeCost` checked it.
 */
export function isChargeCostLinkTaken(
  error: { code?: string; message?: string } | null | undefined
): boolean {
  return (
    error?.code === "23505" &&
    /serviceJobItem_(reimbursementLineId|purchaseInvoiceLineId)_key/.test(
      error.message ?? ""
    )
  );
}

/**
 * A charge's paid cost: the line it links to and the unit cost that line
 * gives it (its amount ÷ the charge's quantity), or no link and no cost.
 * Refuses both links at once, a line the company has not posted, and a line
 * that already pays another charge.
 */
export async function chargeCost(
  ctx: ServiceContext,
  charge: {
    id?: string;
    quantity: number;
    reimbursementLineId?: string;
    purchaseInvoiceLineId?: string;
  }
): Promise<
  | {
      unitCost: number;
      reimbursementLineId: string | null;
      purchaseInvoiceLineId: string | null;
    }
  | CarbonError
> {
  const { reimbursementLineId, purchaseInvoiceLineId } = charge;
  if (reimbursementLineId && purchaseInvoiceLineId) {
    return ctx.error(
      "validation",
      "A charge is paid by one line: a reimbursement line or a supplier invoice line"
    );
  }
  if (!reimbursementLineId && !purchaseInvoiceLineId) {
    return {
      unitCost: 0,
      reimbursementLineId: null,
      purchaseInvoiceLineId: null
    };
  }

  const client = ctx.asCaller.supabase;
  const line = await getCostLine(client, ctx.company.id, {
    reimbursementLineId,
    purchaseInvoiceLineId
  });
  if (line.error) {
    return ctx.error("internal", "Failed to load the cost line", line.error);
  }
  if (!line.data) {
    return ctx.error(
      "notFound",
      "Cost line not found. Link a line of a posted reimbursement or supplier invoice."
    );
  }
  const paid = await chargesPaidBy(
    client,
    ctx.company.id,
    [line.data],
    charge.id
  );
  if (paid.error) {
    return ctx.error("internal", "Failed to load the cost line", paid.error);
  }
  const other = paid.data[0];
  if (other) {
    return ctx.error(
      "rule",
      other.serviceJobId
        ? `This line already pays a charge on ${other.serviceJobId}`
        : CHARGE_COST_LINE_TAKEN
    );
  }
  return {
    unitCost: round(line.data.amount / charge.quantity),
    reimbursementLineId: reimbursementLineId ?? null,
    purchaseInvoiceLineId: purchaseInvoiceLineId ?? null
  };
}

type AssignmentInput = Omit<
  z.infer<typeof serviceJobAssignmentValidator>,
  "id"
>;

/** Schedules a technician on a job for a day (`createdBy`), or saves it (`id`). */
export async function upsertServiceJobAssignment(
  client: Client,
  assignment:
    | (AssignmentInput & { companyId: string; createdBy: string })
    | (AssignmentInput & { id: string; companyId: string; updatedBy: string })
) {
  const values = {
    employeeId: assignment.employeeId,
    scheduledDate: assignment.scheduledDate,
    plannedHours: assignment.plannedHours ?? null,
    note: assignment.note ?? null
  };
  if ("createdBy" in assignment) {
    return client
      .from("serviceJobAssignment")
      .insert({
        ...values,
        serviceJobId: assignment.serviceJobId,
        companyId: assignment.companyId,
        createdBy: assignment.createdBy
      })
      .select("id")
      .single();
  }
  return client
    .from("serviceJobAssignment")
    .update({
      ...values,
      updatedBy: assignment.updatedBy,
      updatedAt: datetime.timestamp()
    })
    .eq("id", assignment.id)
    .eq("serviceJobId", assignment.serviceJobId)
    .eq("companyId", assignment.companyId)
    .select("id")
    .single();
}

/**
 * Moves an assignment to another technician or day, in one transaction. When
 * the job is already scheduled for that technician on that day, the two merge:
 * the planned hours add (no planned hours on either side leaves none).
 */
export async function moveServiceJobAssignment(
  db: Kysely<KyselyDatabase>,
  args: {
    id: string;
    companyId: string;
    userId: string;
    employeeId: string;
    scheduledDate: string;
  }
): Promise<{ id: string; serviceJobId: string }> {
  return db.transaction().execute(async (trx) => {
    const source = await trx
      .selectFrom("serviceJobAssignment")
      .select(["id", "serviceJobId", "plannedHours", "note"])
      .where("id", "=", args.id)
      .where("companyId", "=", args.companyId)
      .executeTakeFirstOrThrow();

    const target = await trx
      .selectFrom("serviceJobAssignment")
      .select(["id", "plannedHours", "note"])
      .where("companyId", "=", args.companyId)
      .where("serviceJobId", "=", source.serviceJobId)
      .where("employeeId", "=", args.employeeId)
      .where("scheduledDate", "=", args.scheduledDate)
      .where("id", "!=", source.id)
      .executeTakeFirst();

    const now = datetime.timestamp();
    if (target) {
      const plannedHours =
        source.plannedHours === null || target.plannedHours === null
          ? null
          : Number(source.plannedHours) + Number(target.plannedHours);
      await trx
        .updateTable("serviceJobAssignment")
        .set({
          plannedHours,
          note: target.note ?? source.note,
          updatedBy: args.userId,
          updatedAt: now
        })
        .where("id", "=", target.id)
        .where("companyId", "=", args.companyId)
        .execute();
      await trx
        .deleteFrom("serviceJobAssignment")
        .where("id", "=", source.id)
        .where("companyId", "=", args.companyId)
        .execute();
      return { id: target.id, serviceJobId: source.serviceJobId };
    }

    await trx
      .updateTable("serviceJobAssignment")
      .set({
        employeeId: args.employeeId,
        scheduledDate: args.scheduledDate,
        updatedBy: args.userId,
        updatedAt: now
      })
      .where("id", "=", source.id)
      .where("companyId", "=", args.companyId)
      .execute();
    return { id: source.id, serviceJobId: source.serviceJobId };
  });
}

export async function deleteServiceJobAssignment(
  client: Client,
  args: { id: string; companyId: string }
) {
  return client
    .from("serviceJobAssignment")
    .delete()
    .eq("id", args.id)
    .eq("companyId", args.companyId)
    .select("id")
    .single();
}

// --- Service jobs: postings ---------------------------------------------------

export const postServiceJobPermission = {
  "service.jobs": "Edit"
} satisfies PermissionRule<z.output<typeof postServiceJobInput>>;

/**
 * One 'Service Job' journal of a job's lines, each tagged with the job's
 * location when a Location dimension is active. Returns the journal's id.
 */
async function writeServiceJobJournal(
  trx: Transaction<KyselyDatabase>,
  args: {
    job: { id: string; locationId: string };
    lines: ServiceJobJournalLine[];
    description: string;
    postingStatus: AutomaticJournalStatus;
    postingDate: string;
    companyId: string;
    userId: string;
  }
): Promise<string> {
  const { job, lines, postingStatus, postingDate, companyId, userId } = args;
  // A Provisional journal has no accounting period.
  const accountingPeriodId =
    postingStatus === "Posted"
      ? (await resolveAccountingPeriod(trx, companyId, postingDate, "current"))
          .id
      : null;
  const journalId = await createAdjustmentJournal(trx, {
    companyId,
    accountingPeriodId,
    status: postingStatus,
    description: args.description,
    postingDate,
    userId,
    sourceType: "Service Job"
  });

  const lineIds = await allocateJournalLineIds(trx, lines.length);
  const journalLineReference = nanoid();
  await trx
    .insertInto("journalLine")
    .values(
      lines.map((line, index) => ({
        id: lineIds[index],
        journalId,
        accountId: line.accountId,
        description: line.description,
        accountDefaultRole: line.accountDefaultRole,
        amount: line.amount,
        quantity: 1,
        documentType: "Service Job" as const,
        documentId: job.id,
        journalLineReference,
        companyId
      }))
    )
    .execute();

  const location = await trx
    .selectFrom("dimension")
    .innerJoin("company", "company.companyGroupId", "dimension.companyGroupId")
    .select(["dimension.id"])
    .where("company.id", "=", companyId)
    .where("dimension.active", "=", true)
    .where("dimension.entityType", "=", "Location")
    .executeTakeFirst();
  if (location && lineIds.length > 0) {
    await trx
      .insertInto("journalLineDimension")
      .values(
        lineIds.map((journalLineId) => ({
          journalLineId,
          dimensionId: location.id,
          valueId: job.locationId,
          companyId
        }))
      )
      .execute();
  }
  return journalId;
}

/** The account defaults a service job posting reads. */
async function serviceJobAccountDefaults(
  trx: Transaction<KyselyDatabase>,
  companyId: string
) {
  const defaults = await trx
    .selectFrom("accountDefault")
    .select([
      "costOfServiceAccount",
      "costOfGoodsSoldAccount",
      "warrantyExpenseAccount",
      "laborAbsorptionAccount",
      "retainedEarningsAccount"
    ])
    .where("companyId", "=", companyId)
    .executeTakeFirst();
  if (!defaults) throw new Error("Error getting account defaults");
  return defaults;
}

/** Re-derives the RMA status of the line a job was created for. */
async function refreshJobReturnOrder(
  trx: Transaction<KyselyDatabase>,
  salesReturnOrderLineId: string | null,
  companyId: string,
  userId: string
) {
  if (!salesReturnOrderLineId) return;
  const line = await trx
    .selectFrom("salesReturnOrderLine")
    .select(["salesReturnOrderId"])
    .where("id", "=", salesReturnOrderLineId)
    .where("companyId", "=", companyId)
    .executeTakeFirst();
  if (!line) return;
  await refreshSalesReturnOrderStatus(
    trx,
    line.salesReturnOrderId,
    companyId,
    userId
  );
}

/**
 * Reconciles the cost of a job's closed time entries with the journal, inside
 * the caller's transaction. Each entry with `hours` > 0 and no running clock
 * costs hours × its `unitCost`; an entry with no `unitCost` takes the
 * company's `serviceLaborCostRate` and keeps it, so a later rate change never
 * moves a posted entry. The desired pair per entry is Dr the job's coverage
 * account / Cr laborAbsorptionAccount, keyed by
 * `journalReference.to.serviceJobTime`; the difference from what the journal
 * already holds posts as 'Service Job' journals. Each entry's difference is
 * dated on its `entryDate`, as the revenue recognition run counts the hours,
 * unless that day's period is Closed or Locked (`serviceTimePostingDates`);
 * then, and for a deleted entry, it is dated today. One journal per posting
 * date: an entry's lines balance, so each journal balances. A deleted entry
 * reverses, and a coverage change moves the posted cost. Returns the first
 * journal's id, or null when nothing changed. Copies `postMaintenanceEvent`.
 */
export async function reconcileServiceJobTime(
  trx: Transaction<KyselyDatabase>,
  args: { companyId: string; serviceJobId: string; userId: string }
): Promise<string | null> {
  const { companyId, userId } = args;
  const job = await lockServiceJob(trx, {
    serviceJobId: args.serviceJobId,
    companyId
  });
  // The database refuses the journal while another system keeps the books;
  // the entries stay unrated and are costed later.
  if (await isPostingLocked(trx, companyId)) return null;
  // Provisional before the company's accounting cutover, Posted after it.
  const cutoverDate = await readAccountingCutoverDate(trx, companyId);
  const postingStatus = postingStatusFor(cutoverDate);

  const [
    time,
    entryDates,
    settings,
    defaults,
    location,
    priorLines,
    supersededLines
  ] = await Promise.all([
    trx
      .selectFrom("serviceJobTime")
      .select(["id", "hours", "unitCost"])
      .where("serviceJobId", "=", job.id)
      .where("companyId", "=", companyId)
      .where("hours", ">", 0)
      .where((eb) =>
        eb.or([eb("startTime", "is", null), eb("endTime", "is not", null)])
      )
      .execute(),
    // Every entry's day, also one now at 0 hours: its reversal posts there.
    trx
      .selectFrom("serviceJobTime")
      .select(["id", "entryDate"])
      .where("serviceJobId", "=", job.id)
      .where("companyId", "=", companyId)
      .execute(),
    trx
      .selectFrom("companySettings")
      .select("serviceLaborCostRate")
      .where("id", "=", companyId)
      .executeTakeFirst(),
    serviceJobAccountDefaults(trx, companyId),
    trx
      .selectFrom("dimension")
      .innerJoin(
        "company",
        "company.companyGroupId",
        "dimension.companyGroupId"
      )
      .select(["dimension.id"])
      .where("company.id", "=", companyId)
      .where("dimension.active", "=", true)
      .where("dimension.entityType", "=", "Location")
      .executeTakeFirst(),
    trx
      .selectFrom("journalLine")
      .innerJoin("journal", (join) =>
        join
          .onRef("journal.id", "=", "journalLine.journalId")
          .onRef("journal.companyId", "=", "journalLine.companyId")
      )
      .select([
        "journalLine.id",
        "journalLine.documentLineReference",
        "journalLine.accountId",
        "journalLine.amount"
      ])
      .where("journalLine.documentType", "=", "Service Job")
      .where("journalLine.documentId", "=", job.id)
      .where("journalLine.documentLineReference", "like", "service-job-time:%")
      .where("journalLine.companyId", "=", companyId)
      .where("journal.status", "in", [...DOCUMENT_JOURNAL_STATUSES])
      .execute(),
    // Lines the enable superseded: posted before the cutover.
    trx
      .selectFrom("journalLine")
      .innerJoin("journal", (join) =>
        join
          .onRef("journal.id", "=", "journalLine.journalId")
          .onRef("journal.companyId", "=", "journalLine.companyId")
      )
      .select([
        "journalLine.documentLineReference",
        "journalLine.accountId",
        "journalLine.amount"
      ])
      .where("journalLine.documentType", "=", "Service Job")
      .where("journalLine.documentId", "=", job.id)
      .where("journalLine.documentLineReference", "like", "service-job-time:%")
      .where("journalLine.companyId", "=", companyId)
      .where("journal.status", "=", "Superseded")
      .execute()
  ]);

  // Each entry keeps the rate it first posted at.
  const rate =
    settings?.serviceLaborCostRate === null ||
    settings?.serviceLaborCostRate === undefined
      ? null
      : Number(settings.serviceLaborCostRate);
  const unrated = time.filter((entry) => entry.unitCost === null);
  if (unrated.length > 0) {
    if (rate === null) {
      throw new InvalidInputError(SERVICE_LABOR_COST_RATE_MISSING);
    }
    await trx
      .updateTable("serviceJobTime")
      .set({
        unitCost: rate,
        updatedBy: userId,
        updatedAt: datetime.timestamp()
      })
      .where(
        "id",
        "in",
        unrated.map((entry) => entry.id)
      )
      .where("companyId", "=", companyId)
      .execute();
  }
  const entries = time.map((entry) => ({
    id: entry.id,
    hours: Number(entry.hours),
    unitCost: entry.unitCost === null ? (rate ?? 0) : Number(entry.unitCost)
  }));

  // The accounts are resolved only when there is cost to post: an empty
  // default refuses nothing that writes no line.
  const costs = entries.some(
    (entry) => round(entry.hours * entry.unitCost) > EPSILON
  );
  const laborAbsorption = costs
    ? resolveDefaultAccount(defaults, "laborAbsorptionAccount", postingStatus)
    : null;
  const desired =
    costs && laborAbsorption
      ? buildServiceTimeCostGroups({
          entries,
          coverageAccountId: serviceCoverageAccount(
            defaults,
            job.coverage,
            postingStatus
          ),
          laborAbsorptionAccountId: laborAbsorption.accountId,
          dimensions: location
            ? [{ dimensionId: location.id, valueId: job.locationId }]
            : []
        })
      : [];

  // What the journal already holds, with each line's own tags.
  const priorDimensions =
    priorLines.length > 0
      ? await trx
          .selectFrom("journalLineDimension")
          .select(["journalLineId", "dimensionId", "valueId"])
          .where(
            "journalLineId",
            "in",
            priorLines.map((line) => line.id)
          )
          .where("companyId", "=", companyId)
          .execute()
      : [];
  const dimensionsByLine = new Map<string, LaborDimension[]>();
  for (const d of priorDimensions) {
    const list = dimensionsByLine.get(d.journalLineId) ?? [];
    list.push({ dimensionId: d.dimensionId, valueId: d.valueId });
    dimensionsByLine.set(d.journalLineId, list);
  }
  const prior: LaborGroup[] = priorLines.map((line) => ({
    reference: line.documentLineReference ?? "",
    accountId: line.accountId ?? "",
    dimensions: dimensionsByLine.get(line.id) ?? [],
    amount: Number(line.amount)
  }));

  const expenseAccountIds = new Set(
    [
      defaults.costOfServiceAccount,
      defaults.warrantyExpenseAccount,
      defaults.costOfGoodsSoldAccount
    ].filter((id): id is string => !!id)
  );
  const kept = withoutSupersededEntries(
    desired,
    supersededLines.map((line) => ({
      reference: line.documentLineReference ?? "",
      accountId: line.accountId ?? "",
      amount: Number(line.amount)
    })),
    expenseAccountIds
  );
  if (kept.changed.length > 0) {
    throw new InvalidInputError(TIME_ENTRY_BEFORE_CUTOVER_ERROR);
  }
  const delta = diffLaborGroups(kept.desired, prior);
  if (delta.length === 0) return null;

  // Each entry posts on its own day when that day's period takes postings,
  // so its cost lands in the month the revenue run counts its hours.
  const today = datetime
    .today(await getCompanyTimeZone(trx, companyId))
    .toString();
  const entryDateByReference = new Map(
    entryDates.map((entry) => [
      journalReference.to.serviceJobTime(entry.id),
      entry.entryDate
    ])
  );
  const postingDateByEntryDate = await serviceTimePostingDates(trx, {
    companyId,
    entryDates: delta.flatMap((group) => {
      const entryDate = entryDateByReference.get(group.reference);
      return entryDate ? [entryDate] : [];
    }),
    cutoverDate,
    today
  });
  const groupsByPostingDate = new Map<string, LaborGroup[]>();
  for (const group of delta) {
    // A deleted entry has no day any more: its reversal posts today.
    const entryDate = entryDateByReference.get(group.reference);
    const postingDate =
      (entryDate && postingDateByEntryDate.get(entryDate)) || today;
    const groups = groupsByPostingDate.get(postingDate) ?? [];
    groups.push(group);
    groupsByPostingDate.set(postingDate, groups);
  }

  let firstJournalId: string | null = null;
  for (const postingDate of [...groupsByPostingDate.keys()].sort()) {
    const journalId = await writeServiceTimeJournal(trx, {
      job,
      groups: groupsByPostingDate.get(postingDate) ?? [],
      postingDate,
      postingStatus,
      isAdjustment: prior.length > 0,
      defaults,
      expenseAccountIds,
      companyId,
      userId
    });
    firstJournalId ??= journalId;
  }
  return firstJournalId;
}

/**
 * The day each entry's time cost posts, by entry date. Before the cutover
 * (Provisional, no period) it is the entry's own day. After it, the entry's
 * own day while the period that holds it takes postings, else today: a
 * period that is Closed or Locked, or a day before the cutover. A day with no
 * period yet gets one from `resolveAccountingPeriod`, as today's does.
 */
async function serviceTimePostingDates(
  trx: Transaction<KyselyDatabase>,
  args: {
    companyId: string;
    entryDates: string[];
    cutoverDate: string | null;
    today: string;
  }
): Promise<Map<string, string>> {
  const { companyId, cutoverDate, today } = args;
  const entryDates = [...new Set(args.entryDates)].sort();
  const postingDates = new Map<string, string>();
  if (entryDates.length === 0) return postingDates;
  if (!cutoverDate) {
    for (const entryDate of entryDates) postingDates.set(entryDate, entryDate);
    return postingDates;
  }
  // The rows and lock `resolveAccountingPeriod` takes, read without its
  // refusal, in its order: the first period that holds a day is its period.
  const periods = await trx
    .selectFrom("accountingPeriod")
    .select([
      sql<string>`"startDate"::text`.as("startDate"),
      sql<string>`"endDate"::text`.as("endDate"),
      "closeStatus",
      "closedAt"
    ])
    .where("companyId", "=", companyId)
    .where("startDate", "<=", entryDates[entryDates.length - 1])
    .where("endDate", ">=", entryDates[0])
    .orderBy("startDate")
    .orderBy("id")
    .forUpdate()
    .execute();
  for (const entryDate of entryDates) {
    const period = periods.find(
      (row) => row.startDate <= entryDate && row.endDate >= entryDate
    );
    const closed =
      !!period &&
      (period.closeStatus === "Locked" ||
        period.closeStatus === "Closed" ||
        period.closedAt !== null);
    postingDates.set(
      entryDate,
      entryDate < cutoverDate || closed ? today : entryDate
    );
  }
  return postingDates;
}

/** Writes one 'Service Job' time journal for the lines of one posting date. */
async function writeServiceTimeJournal(
  trx: Transaction<KyselyDatabase>,
  args: {
    job: { id: string; serviceJobId: string };
    groups: LaborGroup[];
    postingDate: string;
    postingStatus: AutomaticJournalStatus;
    isAdjustment: boolean;
    defaults: Awaited<ReturnType<typeof serviceJobAccountDefaults>>;
    expenseAccountIds: Set<string>;
    companyId: string;
    userId: string;
  }
): Promise<string> {
  const {
    job,
    groups,
    postingDate,
    postingStatus,
    defaults,
    expenseAccountIds,
    companyId,
    userId
  } = args;
  // A Provisional journal has no accounting period.
  const accountingPeriodId =
    postingStatus === "Posted"
      ? (await resolveAccountingPeriod(trx, companyId, postingDate, "current"))
          .id
      : null;
  const journalId = await createAdjustmentJournal(trx, {
    companyId,
    accountingPeriodId,
    status: postingStatus,
    description: `Service Job Time ${job.serviceJobId}${
      args.isAdjustment ? " (Adjustment)" : ""
    }`,
    postingDate,
    userId,
    sourceType: "Service Job"
  });

  // One line per insert: each carries its own tags, and a multi-row
  // RETURNING does not promise insert order.
  const journalLineReference = nanoid();
  for (const group of groups) {
    const isCostLine = expenseAccountIds.has(group.accountId);
    const line = await trx
      .insertInto("journalLine")
      .values({
        journalId,
        accountId: group.accountId,
        description: isCostLine
          ? group.accountId === defaults.warrantyExpenseAccount
            ? "Warranty Expense"
            : "Cost of Service"
          : "Labor Absorption",
        // A Provisional absorption line on Retained Earnings is a stand-in,
        // the new one or the reversal of a prior one; the enable re-points it.
        accountDefaultRole:
          postingStatus === "Provisional" &&
          !isCostLine &&
          group.accountId === defaults.retainedEarningsAccount
            ? "laborAbsorptionAccount"
            : null,
        amount: group.amount,
        quantity: 1,
        documentType: "Service Job",
        documentId: job.id,
        documentLineReference: group.reference,
        journalLineReference,
        companyId
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    if (group.dimensions.length > 0) {
      await trx
        .insertInto("journalLineDimension")
        .values(
          group.dimensions.map((d) => ({
            journalLineId: line.id,
            dimensionId: d.dimensionId,
            valueId: d.valueId,
            companyId
          }))
        )
        .execute();
    }
  }
  return journalId;
}

/**
 * Runs `post-service-job` `post-time` for one job as the system: the
 * operation has already authorized the change, and a delete-only user must
 * still reverse its cost. Returns the failure's message, or null. Copies
 * `postMaintenanceLabor`.
 */
export async function postServiceJobTime(
  ctx: ServiceContext,
  serviceJobId: string
): Promise<string | null> {
  const posting = await invokePosting(
    {
      db: ctx.asSystem.pg,
      companyId: ctx.company.id,
      userId: ctx.auditUserId
    },
    "post-service-job",
    { action: "post-time" as const, serviceJobId },
    postServiceJob
  );
  if (posting.error) {
    logger.error("Failed to post service job time", {
      companyId: ctx.company.id,
      serviceJobId,
      error: posting.error
    });
    return posting.error.message || "Failed to post service job time";
  }
  return null;
}

export const SERVICE_JOB_UNIT_LEFT_ERROR =
  "This unit has already left the repair; it cannot be reopened.";

/**
 * Refuses to reopen a job whose RMA unit has moved on: shipped back,
 * scrapped, or replaced. Reopening would put work on a unit the depot no
 * longer has.
 */
async function refuseReopenOfDepartedUnit(
  trx: Transaction<KyselyDatabase>,
  salesReturnOrderLineId: string | null,
  companyId: string
) {
  if (!salesReturnOrderLineId) return;
  const [line, replacement] = await Promise.all([
    trx
      .selectFrom("salesReturnOrderLine")
      .select(["quantityShipped", "disposition"])
      .where("id", "=", salesReturnOrderLineId)
      .where("companyId", "=", companyId)
      .executeTakeFirst(),
    trx
      .selectFrom("salesOrderLine")
      .select("id")
      .where("salesReturnOrderLineId", "=", salesReturnOrderLineId)
      .where("companyId", "=", companyId)
      .limit(1)
      .executeTakeFirst()
  ]);
  if (
    replacement ||
    (line && (Number(line.quantityShipped) > 0 || line.disposition === "Scrap"))
  ) {
    throw new InvalidInputError(SERVICE_JOB_UNIT_LEFT_ERROR);
  }
}

const COMPLETABLE_STATUSES: ReadonlySet<string> = new Set([
  "Open",
  "In Progress",
  "On Hold"
]);

/**
 * Completes, reopens or changes the coverage of a service job, or posts its
 * time, in one transaction with the job row locked.
 *
 * - `complete` refuses a clock still running, runs the time reconcile
 *   (`reconcileServiceJobTime`) and sets the job Completed. It writes no
 *   journal of its own; the reconcile's journal, if any, is `journalId`. An
 *   estimate is never required.
 * - `reopen` moves a Completed job back to In Progress and writes no
 *   journal. An Invoiced job cannot reopen, nor can a job whose RMA unit was
 *   shipped back, scrapped or replaced.
 * - `set-coverage` moves the cost of the parts already issued from the old
 *   coverage account to the new one, in one journal, sets the coverage, then
 *   runs the time reconcile, which moves the posted time. `journalId` is the
 *   parts journal, else the time journal. Refused once the job is Completed.
 * - `post-time` runs the time reconcile alone.
 *
 * Completing and reopening a job from an RMA line re-derive that RMA's status.
 */
export async function postServiceJob(
  ctx: ServiceContext,
  raw: z.input<typeof postServiceJobInput>
): Promise<PostServiceJobResult> {
  const input = postServiceJobInput.parse(raw);
  const db = ctx.asSystem.pg;
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const postingDate = datetime
    .today(await getCompanyTimeZone(db, companyId))
    .toString();

  return db.transaction().execute(async (trx) => {
    // Provisional before the company's accounting cutover, Posted after it.
    const postingStatus = await journalPostingStatus(trx, companyId);
    const now = datetime.timestamp();

    switch (input.action) {
      case "complete": {
        const job = await lockServiceJob(trx, {
          serviceJobId: input.serviceJobId,
          companyId
        });
        if (!COMPLETABLE_STATUSES.has(job.status)) {
          throw new InvalidInputError(
            `A job that is ${job.status} cannot be completed.`
          );
        }

        const running = await trx
          .selectFrom("serviceJobTime")
          .select("id")
          .where("serviceJobId", "=", job.id)
          .where("companyId", "=", companyId)
          .where("startTime", "is not", null)
          .where("endTime", "is", null)
          .limit(1)
          .executeTakeFirst();
        if (running) {
          throw new InvalidInputError("Stop the running clock first.");
        }

        // Time posts as it is logged; Complete only catches up what a
        // failed post-after-write left behind, and refuses if it cannot.
        const journalId = await reconcileServiceJobTime(trx, {
          companyId,
          serviceJobId: job.id,
          userId
        });

        await trx
          .updateTable("serviceJob")
          .set({
            status: "Completed",
            completedAt: now,
            ...(input.signedByName !== undefined
              ? { signedByName: input.signedByName }
              : {}),
            ...(input.signaturePath !== undefined
              ? { signaturePath: input.signaturePath }
              : {}),
            updatedBy: userId,
            updatedAt: now
          })
          .where("id", "=", job.id)
          .where("companyId", "=", companyId)
          .execute();

        await refreshJobReturnOrder(
          trx,
          job.salesReturnOrderLineId,
          companyId,
          userId
        );
        return {
          success: true,
          serviceJobId: job.id,
          status: "Completed",
          journalId
        };
      }

      case "reopen": {
        const job = await lockServiceJob(trx, {
          serviceJobId: input.serviceJobId,
          companyId
        });
        if (job.status === "Invoiced") {
          throw new InvalidInputError("An invoiced job cannot be reopened.");
        }
        if (job.status !== "Completed") {
          throw new InvalidInputError(
            `A job that is ${job.status} cannot be reopened.`
          );
        }
        await refuseReopenOfDepartedUnit(
          trx,
          job.salesReturnOrderLineId,
          companyId
        );

        await trx
          .updateTable("serviceJob")
          .set({
            status: "In Progress",
            completedAt: null,
            updatedBy: userId,
            updatedAt: now
          })
          .where("id", "=", job.id)
          .where("companyId", "=", companyId)
          .execute();

        await refreshJobReturnOrder(
          trx,
          job.salesReturnOrderLineId,
          companyId,
          userId
        );
        return {
          success: true,
          serviceJobId: job.id,
          status: "In Progress",
          journalId: null
        };
      }

      case "set-coverage": {
        const job = await lockServiceJob(trx, {
          serviceJobId: input.serviceJobId,
          companyId,
          open: true
        });
        if (job.coverage === input.coverage) {
          return {
            success: true,
            serviceJobId: job.id,
            status: job.status,
            journalId: null
          };
        }

        // What the issued parts cost, net of returns: the job's own cost rows
        // are signed, issues negative.
        const [booked, defaults] = await Promise.all([
          trx
            .selectFrom("costLedger")
            .select((eb) => eb.fn.sum<number>("cost").as("cost"))
            .where("documentType", "=", "Service Job Consumption")
            .where("documentId", "=", job.id)
            .where("companyId", "=", companyId)
            .executeTakeFirst(),
          serviceJobAccountDefaults(trx, companyId)
        ]);
        const partsCost = -Number(booked?.cost ?? 0);

        const lines = buildCoverageReclassLines({
          from: {
            coverage: job.coverage,
            accountId: serviceCoverageAccount(
              defaults,
              job.coverage,
              postingStatus
            )
          },
          to: {
            coverage: input.coverage,
            accountId: serviceCoverageAccount(
              defaults,
              input.coverage,
              postingStatus
            )
          },
          partsCost
        });
        const journalId =
          lines.length > 0 && !(await isPostingLocked(trx, companyId))
            ? await writeServiceJobJournal(trx, {
                job,
                lines,
                description: `Service Job ${job.serviceJobId} coverage ${job.coverage} to ${input.coverage}`,
                postingStatus,
                postingDate,
                companyId,
                userId
              })
            : null;

        await trx
          .updateTable("serviceJob")
          .set({ coverage: input.coverage, updatedBy: userId, updatedAt: now })
          .where("id", "=", job.id)
          .where("companyId", "=", companyId)
          .execute();
        // Time takes its billable flag from the coverage it was logged under,
        // so a job that becomes Billable bills the hours logged before.
        if (input.coverage === "Billable" && job.coverage !== "Billable") {
          await trx
            .updateTable("serviceJobTime")
            .set({ billable: true, updatedBy: userId, updatedAt: now })
            .where("serviceJobId", "=", job.id)
            .where("companyId", "=", companyId)
            .execute();
        }
        // The posted time moves to the new coverage account.
        const timeJournalId = await reconcileServiceJobTime(trx, {
          companyId,
          serviceJobId: job.id,
          userId
        });
        return {
          success: true,
          serviceJobId: job.id,
          status: job.status,
          journalId: journalId ?? timeJournalId
        };
      }

      case "post-time": {
        const job = await lockServiceJob(trx, {
          serviceJobId: input.serviceJobId,
          companyId
        });
        const journalId = await reconcileServiceJobTime(trx, {
          companyId,
          serviceJobId: job.id,
          userId
        });
        return {
          success: true,
          serviceJobId: job.id,
          status: job.status,
          journalId
        };
      }
    }
  });
}

// --- Service jobs: the invoice ------------------------------------------------
//
// Invoices a Completed Billable job: one Draft sales invoice of its billable
// time, parts and charges, or of its fixed price (`planServiceJobInvoiceLines`).
// It follows create-service-order-invoice (sequence, opportunity, header,
// salesInvoiceShipment, then lines). Every line carries `serviceJobId`, so
// post-sales-invoice posts revenue only for it: the parts already left stock
// when they were issued, and each time entry posted its cost when logged.

export const createServiceInvoiceInput = z.object({
  serviceJobId: z.string().min(1),
  /** The price of a Fixed Price job that has none, saved before billing. */
  fixedPrice: z.number().min(0).optional()
});

export type CreateServiceInvoiceResult = {
  success: true;
  salesInvoiceId: string;
  /** The readable invoice id. */
  invoiceId: string;
};

export const createServiceInvoicePermission = {
  "service.jobs": "Edit",
  "invoicing.salesInvoices": "Create"
} satisfies PermissionRule<z.output<typeof createServiceInvoiceInput>>;

/**
 * Drafts the invoice of one Completed Billable service job, in one
 * transaction:
 * 1. locks the job and refuses unless it is Completed and Billable; a
 *    `fixedPrice` is saved on a Fixed Price job that has none (the Create
 *    Invoice dialog asks for it) and refused on any other job;
 * 2. builds the lines (`planServiceJobInvoiceLines`): Time and Materials bills
 *    one Labor line, Σ billable hours × the job's bill rate, then each
 *    billable Part and Charge; Fixed Price bills one plain line, with no
 *    item, at the fixed price;
 * 3. inserts the opportunity, the header (the customer, the job's location,
 *    the customer's payment term and currency) and `salesInvoiceShipment`;
 * 4. inserts the lines, each with `serviceJobId`;
 * 5. stamps the job with the invoice and sets it Invoiced.
 * Each line takes the tax a new invoice line takes on the invoice date: the
 * job's ship-to's code, else the customer's (`serviceInvoiceLineTaxes`).
 */
export async function createServiceInvoice(
  ctx: ServiceContext,
  raw: z.input<typeof createServiceInvoiceInput>
): Promise<CreateServiceInvoiceResult> {
  const { serviceJobId, fixedPrice } = createServiceInvoiceInput.parse(raw);
  const db = ctx.asSystem.pg;
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const today = datetime
    .today(await getCompanyTimeZone(db, companyId))
    .toString();

  return db.transaction().execute(async (trx) => {
    // Row lock: two invoices of one job must not both bill it.
    const job = await lockServiceJob(trx, { serviceJobId, companyId });
    if (job.status === "Invoiced") {
      throw new InvalidInputError(
        `Service job ${job.serviceJobId} is already invoiced.`
      );
    }
    if (job.status !== "Completed") {
      throw new InvalidInputError(
        `Service job ${job.serviceJobId} is ${job.status}. Only a Completed job is invoiced.`
      );
    }
    if (job.coverage !== "Billable") {
      throw new InvalidInputError(
        `Service job ${job.serviceJobId} is ${job.coverage}. Only a Billable job is invoiced.`
      );
    }
    if (fixedPrice !== undefined) {
      if (job.billingMethod !== "Fixed Price") {
        throw new InvalidInputError(
          "Only a Fixed Price job has a fixed price."
        );
      }
      if (job.fixedPrice !== null) {
        throw new InvalidInputError(
          `Service job ${job.serviceJobId} already has a fixed price.`
        );
      }
      await trx
        .updateTable("serviceJob")
        .set({
          fixedPrice,
          updatedBy: userId,
          updatedAt: datetime.timestamp()
        })
        .where("id", "=", job.id)
        .where("companyId", "=", companyId)
        .execute();
    }
    const jobFixedPrice =
      fixedPrice ?? (job.fixedPrice === null ? null : Number(job.fixedPrice));
    const customerId = job.customerId;

    const [time, items, customerPayment, customer, company] = await inOrder([
      () =>
        trx
          .selectFrom("serviceJobTime")
          .select(["hours", "billable"])
          .where("serviceJobId", "=", job.id)
          .where("companyId", "=", companyId)
          .execute(),
      () =>
        trx
          .selectFrom("serviceJobItem")
          .innerJoin("item", (join) =>
            join
              .onRef("item.id", "=", "serviceJobItem.itemId")
              .onRef("item.companyId", "=", "serviceJobItem.companyId")
          )
          .select([
            "serviceJobItem.lineType",
            "serviceJobItem.itemId",
            "serviceJobItem.description",
            "serviceJobItem.quantity",
            "serviceJobItem.unitPrice",
            "serviceJobItem.billable",
            "serviceJobItem.unitOfMeasureCode",
            "item.name as itemName",
            "item.unitOfMeasureCode as itemUnitOfMeasureCode"
          ])
          .where("serviceJobItem.serviceJobId", "=", job.id)
          .where("serviceJobItem.companyId", "=", companyId)
          .orderBy("serviceJobItem.createdAt")
          .orderBy("serviceJobItem.id")
          .execute(),
      () => maybeSingle(trx, "customerPayment", { customerId, companyId }),
      () => maybeSingle(trx, "customer", { id: customerId, companyId }),
      () =>
        maybeSingle(
          trx,
          "company",
          { id: companyId },
          { columns: ["baseCurrencyCode"] }
        )
    ]);
    if (customerPayment.error) throw customerPayment.error;
    if (customer.error) throw customer.error;
    if (company.error) throw company.error;

    const lines = planServiceJobInvoiceLines({
      job: {
        serviceJobId: job.serviceJobId,
        billingMethod: job.billingMethod,
        fixedPrice: jobFixedPrice,
        laborBillRate:
          job.laborBillRate === null ? null : Number(job.laborBillRate)
      },
      time: time.map((entry) => ({
        hours: Number(entry.hours),
        billable: entry.billable
      })),
      items: items.map((item) => ({
        lineType: item.lineType,
        itemId: item.itemId,
        description: item.description || item.itemName,
        quantity: Number(item.quantity),
        unitPrice: Number(item.unitPrice),
        billable: item.billable,
        unitOfMeasureCode: item.unitOfMeasureCode ?? item.itemUnitOfMeasureCode
      }))
    });

    const currencyCode =
      customer.data?.currencyCode ?? company.data?.baseCurrencyCode ?? "USD";
    // 1 for the base currency; raises on a missing rate.
    const rate = await rpcValue(trx, "get_exchange_rate", {
      p_company_id: companyId,
      p_currency_code: currencyCode
    });
    if (rate.error) throw new Error(rate.error.message);
    const exchangeRate = Number(rate.data);

    // Each line's tax, as any new invoice line takes it: the job's ship-to's
    // code, else the customer's, on the invoice date; none for an exempt
    // customer or a non-taxable item.
    const lineTaxes = await serviceInvoiceLineTaxes(ctx, trx, {
      customerId,
      customerLocationId: job.customerLocationId,
      date: today,
      itemIds: lines.map((line) => line.itemId)
    });

    const subtotal = round(
      lines.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0)
    );
    const totalTax = round(
      lines.reduce(
        (sum, line) =>
          sum +
          line.quantity * line.unitPrice * lineTaxes(line.itemId).taxPercent,
        0
      )
    );

    const readableInvoiceId = await getNextSequence(
      trx,
      "salesInvoice",
      companyId
    );
    // Every sales invoice has an opportunity: its documents live under the
    // opportunity's storage folder.
    const opportunity = await trx
      .insertInto("opportunity")
      .values({ companyId, customerId })
      .returning(["id"])
      .executeTakeFirstOrThrow();
    const invoice = await trx
      .insertInto("salesInvoice")
      .values({
        invoiceId: readableInvoiceId,
        status: "Draft",
        customerId,
        invoiceCustomerId:
          customerPayment.data?.invoiceCustomerId ?? customerId,
        invoiceCustomerContactId:
          customerPayment.data?.invoiceCustomerContactId ?? null,
        invoiceCustomerLocationId:
          customerPayment.data?.invoiceCustomerLocationId ?? null,
        locationId: job.locationId,
        paymentTermId: customerPayment.data?.paymentTermId ?? null,
        currencyCode,
        exchangeRate,
        customerReference: job.serviceJobId,
        dateIssued: today,
        subtotal,
        totalDiscount: 0,
        totalTax,
        totalAmount: round(subtotal + totalTax),
        opportunityId: opportunity.id,
        companyId,
        createdBy: userId
      })
      .returning(["id"])
      .executeTakeFirstOrThrow();

    await trx
      .insertInto("salesInvoiceShipment")
      .values({
        id: invoice.id,
        locationId: job.locationId,
        customerLocationId: job.customerLocationId,
        shippingCost: 0,
        companyId,
        createdBy: userId
      })
      .execute();

    await trx
      .insertInto("salesInvoiceLine")
      .values(
        lines.map((line, index) => ({
          invoiceId: invoice.id,
          invoiceLineType: line.invoiceLineType,
          description: line.description,
          itemId: line.itemId,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          unitOfMeasureCode: line.unitOfMeasureCode,
          ...lineTaxes(line.itemId),
          exchangeRate,
          locationId: job.locationId,
          serviceJobId: job.id,
          sortOrder: index + 1,
          companyId,
          createdBy: userId
        }))
      )
      .execute();

    await trx
      .updateTable("serviceJob")
      .set({
        status: "Invoiced",
        salesInvoiceId: invoice.id,
        updatedBy: userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", job.id)
      .where("companyId", "=", companyId)
      .execute();

    return {
      success: true,
      salesInvoiceId: invoice.id,
      invoiceId: readableInvoiceId
    };
  });
}

/**
 * The tax of a service invoice's lines, by item (`customerLineTaxes`, read
 * inside `trx`): the default a new invoice line opens with, the customer's
 * bare percent included. A code with no rate in force on `date` is refused.
 */
export function serviceInvoiceLineTaxes(
  ctx: ServiceContext,
  trx: Transaction<KyselyDatabase>,
  args: {
    customerId: string;
    customerLocationId: string | null;
    date: string;
    itemIds: ReadonlyArray<string | null>;
  }
): Promise<(itemId: string | null) => LineTax> {
  return customerLineTaxes(trx, { companyId: ctx.company.id, ...args });
}

/**
 * Files a sent estimate's PDF in the job's files
 * (`${companyId}/service-job/${jobId}`, the folder the job page lists), named
 * by the job and the time it was sent so each send keeps its own copy. No
 * `document` row: `documentSourceType` has no service job value.
 */
export async function fileServiceJobEstimatePdf(
  ctx: ServiceContext,
  args: { jobId: string; serviceJobId: string; pdf: Buffer }
): Promise<{ fileName: string } | CarbonError> {
  const companyId = ctx.company.id;
  const fileName = stripSpecialCharacters(
    `${args.serviceJobId} - Estimate - ${datetime.timestamp().slice(0, -5)}.pdf`
  );
  const upload = await storage(ctx.asSystem.supabase)
    .company(companyId)
    .upload(`${companyId}/service-job/${args.jobId}/${fileName}`, args.pdf, {
      cacheControl: `${12 * 60 * 60}`,
      contentType: "application/pdf",
      upsert: true
    });
  if (upload.error) {
    return ctx.error(
      "internal",
      "Failed to file the estimate PDF",
      upload.error
    );
  }
  return { fileName };
}
/**
 * Emails a service job's estimate to a customer contact, the PDF attached,
 * from the sending user (who is copied). Throws when the contact has no email
 * or a record cannot be read: the caller keeps the send and reports a
 * warning.
 */
export async function emailServiceJobEstimate(
  ctx: ServiceContext,
  args: {
    serviceJobId: string;
    customerContactId: string;
    cc?: string[];
    companyName: string;
    total: string;
    itemName: string | null;
    serial: string | null;
    pdf: Buffer;
    fileName: string;
  }
) {
  const serviceRole = ctx.asSystem.supabase;
  const companyId = ctx.company.id;
  const [customerContact, user] = await Promise.all([
    getCustomerContact(serviceRole, args.customerContactId, companyId),
    getUser(serviceRole, ctx.auditUserId)
  ]);
  const recipient = customerContact.data?.contact;
  if (!recipient?.email) throw new Error("The contact has no email address");
  if (!user.data) throw new Error("Failed to get user");

  const template = ServiceJobEstimateEmail({
    companyName: args.companyName,
    serviceJobId: args.serviceJobId,
    total: args.total,
    itemName: args.itemName,
    serial: args.serial,
    recipientName: recipient.firstName,
    senderName: [user.data.firstName, user.data.lastName]
      .filter(Boolean)
      .join(" ")
  });
  const [html, text] = await Promise.all([
    render(template),
    render(template, { plainText: true })
  ]);

  await trigger("send-email", {
    to: [user.data.email, recipient.email],
    cc: args.cc?.length ? args.cc : undefined,
    from: user.data.email,
    subject: `Estimate ${args.serviceJobId}`,
    html,
    text,
    attachments: [
      { filename: args.fileName, content: args.pdf.toString("base64") }
    ],
    companyId
  });
}

// --- Service visits --------------------------------------------------------------

export const SERVICE_VISITS_PAGING = {
  defaultSorts: [{ column: "visitDate", ascending: true }]
};

const VISIT_COLUMNS =
  "*, type:serviceVisitType!serviceVisit_visitTypeId_fkey(id, name, kind, wholeDay, durationMinutes), crew:crew!serviceVisit_crewId_fkey(id, name, groupId), customer:customer!serviceVisit_customerId_fkey(id, name), location:customerLocation!serviceVisit_customerLocationId_fkey(id, name), contact:customerContact!serviceVisit_customerContactId_fkey(id, contact(fullName, email, mobilePhone)), salesOrder:salesOrder!serviceVisit_salesOrderId_fkey(id, salesOrderId, status, customFields), serviceJob:serviceJob!serviceVisit_serviceJobId_fkey(id, serviceJobId)";

/** The visits of a company, by day; every page of them. */
export async function getServiceVisits(
  client: Client,
  companyId: string,
  args: Partial<GenericQueryFilters> & {
    startDate?: string | null;
    endDate?: string | null;
    statuses?: readonly VisitStatus[] | null;
    salesOrderId?: string | null;
    crewIds?: readonly string[] | null;
  }
) {
  const buildQuery = () => {
    let query = client
      .from("serviceVisit")
      .select(VISIT_COLUMNS, { count: listCount(args) })
      .eq("companyId", companyId);
    if (args.startDate) query = query.gte("visitDate", args.startDate);
    if (args.endDate) query = query.lte("visitDate", args.endDate);
    if (args.statuses) query = query.in("status", [...args.statuses]);
    if (args.salesOrderId) query = query.eq("salesOrderId", args.salesOrderId);
    if (args.crewIds) query = query.in("crewId", [...args.crewIds]);
    query = setGenericQueryFilters(query, args, SERVICE_VISITS_PAGING);
    return query;
  };
  return args.limit === undefined && args.cursor === undefined
    ? fetchAllRecords(buildQuery)
    : buildQuery();
}

/** No row is "not found"; any other failed read keeps its own error. */
export function visitReadError(ctx: ServiceContext, error: PostgrestError) {
  return error.code === "PGRST116"
    ? ctx.error("notFound", "Visit not found")
    : ctx.error("internal", "Failed to load the visit", error);
}

export async function getServiceVisit(
  client: Client,
  companyId: string,
  id: string
) {
  return client
    .from("serviceVisit")
    .select(VISIT_COLUMNS)
    .eq("id", id)
    .eq("companyId", companyId)
    .single();
}

/** Adjacent reschedules; each record keeps its own history and permissions. */
export async function getVisitNeighbors(
  client: Client,
  companyId: string,
  serviceVisitId: string,
  previousId: string | null
) {
  const fields = "id, visitDate, slot, status" as const;
  const [previous, next] = await Promise.all([
    previousId
      ? client
          .from("serviceVisit")
          .select(fields)
          .eq("companyId", companyId)
          .eq("id", previousId)
          .maybeSingle()
      : Promise.resolve(null),
    client
      .from("serviceVisit")
      .select(fields)
      .eq("companyId", companyId)
      .eq("rescheduledFromId", serviceVisitId)
      .order("visitDate", { ascending: true })
      .order("id", { ascending: true })
      .limit(21)
  ]);
  const error = previous?.error ?? next.error;
  if (error) return { data: null, error };
  const rows = next.data ?? [];
  return {
    data: {
      previous: previous?.data ?? null,
      next: rows.slice(0, 20),
      hasMore: rows.length > 20
    },
    error: null
  };
}

export async function getServiceVisitPieces(
  client: Client,
  companyId: string,
  serviceVisitId: string
) {
  return fetchAllRecords(() =>
    client
      .from("serviceVisitPiece")
      .select("*")
      .eq("companyId", companyId)
      .eq("serviceVisitId", serviceVisitId)
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
}

export async function getServiceVisitEvents(
  client: Client,
  companyId: string,
  serviceVisitId: string
) {
  return fetchAllRecords(() =>
    client
      .from("serviceVisitEvent")
      .select("*")
      .eq("companyId", companyId)
      .eq("serviceVisitId", serviceVisitId)
      .order("sequence", { ascending: true, nullsFirst: true })
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** Read with the service role: the request table has no policy of its own. */
export async function getServiceVisitRequest(
  system: Client,
  companyId: string,
  serviceVisitId: string
) {
  return system
    .from("approvalRequest")
    .select("id, status, requestedBy, requestNotes, decisionBy, decisionAt")
    .eq("companyId", companyId)
    .eq("documentType", "serviceVisit")
    .eq("documentId", serviceVisitId)
    .order("createdAt", { ascending: false })
    .limit(1)
    .maybeSingle();
}

export async function getServiceVisitTypes(client: Client, companyId: string) {
  return fetchAllRecords(() =>
    client
      .from("serviceVisitType")
      .select("*")
      .eq("companyId", companyId)
      .order("sortOrder", { ascending: true })
      .order("name", { ascending: true })
      .order("id", { ascending: true })
  );
}

export async function getCrews(client: Client, companyId: string) {
  return fetchAllRecords(() =>
    client
      .from("crew")
      .select("*")
      .eq("companyId", companyId)
      .order("name", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** The orders a visit of this customer can belong to, newest first. */
export async function getVisitOrders(
  client: Client,
  companyId: string,
  customerId: string
) {
  return fetchAllRecords(() =>
    client
      .from("salesOrder")
      .select("id, salesOrderId, status, customFields")
      .eq("companyId", companyId)
      .eq("customerId", customerId)
      .neq("status", "Cancelled")
      .order("createdAt", { ascending: false })
      .order("id", { ascending: true })
  );
}

/** Reconcile a company order with one SAE folio; neither side is reassigned. */
export async function getSaeOrderMapping(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  orderId: string
) {
  const result = await sql<{ enabled: boolean; folio: string | null }>`
    SELECT COALESCE(i.active, false) AS enabled, m.folio
      FROM (SELECT ${companyId}::text AS company_id) c
      LEFT JOIN "companyIntegration" i ON i."companyId" = c.company_id AND i.id = 'sae'
      LEFT JOIN "serviceSaeOrderMapping" m ON m."companyId" = c.company_id AND m."salesOrderId" = ${orderId}
  `.execute(db);
  return result.rows[0] ?? { enabled: false, folio: null };
}

export async function reconcileSaeOrder(
  db: Kysely<KyselyDatabase>,
  args: { companyId: string; orderId: string; folio: string; userId: string }
): Promise<{ id: string } | null> {
  return db.transaction().execute(async (trx) => {
    const order = await trx
      .selectFrom("salesOrder")
      .select("id")
      .where("companyId", "=", args.companyId)
      .where("id", "=", args.orderId)
      .forUpdate()
      .executeTakeFirst();
    if (!order) return null;
    const inserted = await sql<{ id: string }>`
      INSERT INTO "serviceSaeOrderMapping" ("companyId", "salesOrderId", folio,
        "orderType", "productionComplete", cancelled, "capturedAt", "createdBy")
      VALUES (${args.companyId}, ${args.orderId}, ${args.folio}, 'other', false, true, '-infinity', ${args.userId})
      ON CONFLICT DO NOTHING RETURNING id
    `.execute(trx);
    if (inserted.rows[0]) return inserted.rows[0];
    const existing = await sql<{ id: string }>`
      SELECT id FROM "serviceSaeOrderMapping" WHERE "companyId" = ${args.companyId}
        AND "salesOrderId" = ${args.orderId} AND folio = ${args.folio}
    `.execute(trx);
    return existing.rows[0] ?? null;
  });
}

/** The finished orders, with the visits that could already install them. */
export async function getOrdersToInstall(
  client: Client,
  companyId: string,
  useSae = false
) {
  const orders = await fetchAllRecords(() =>
    (useSae
      ? client
          .from("salesOrder")
          .select(
            "id, salesOrderId, customFields, customerId, customer:customer!salesOrder_customerId_fkey(id, name)"
          )
          .eq("companyId", companyId)
          .neq("status", "Cancelled")
      : client
          .from("salesOrder")
          .select(
            "id, salesOrderId, customFields, customerId, customer:customer!salesOrder_customerId_fkey(id, name)"
          )
          .eq("companyId", companyId)
          .eq("status", "Ready")
    )
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
  if (orders.error) return orders;

  // Embedded to-many relations have their own PostgREST row cap. Read the
  // visits separately so a later blocking visit cannot disappear silently.
  const visits = await fetchAllByIds(
    orders.data.map((order) => order.id),
    (ids) =>
      client
        .from("serviceVisit")
        .select(
          "salesOrderId, status, type:serviceVisitType!serviceVisit_visitTypeId_fkey(kind)"
        )
        .eq("companyId", companyId)
        .in("salesOrderId", ids)
        .order("id", { ascending: true })
  );
  if (visits.error) return { data: null, count: null, error: visits.error };

  const byOrder = new Map<string, typeof visits.data>();
  for (const visit of visits.data) {
    if (!visit.salesOrderId) continue;
    const group = byOrder.get(visit.salesOrderId) ?? [];
    group.push(visit);
    byOrder.set(visit.salesOrderId, group);
  }
  return {
    ...orders,
    data: orders.data.map((order) => ({
      ...order,
      visits: byOrder.get(order.id) ?? []
    }))
  };
}

/** SAE is optional; the integration row is never read through the caller. */
export async function usesSaeForVisits(
  db: Kysely<KyselyDatabase>,
  companyId: string
) {
  const integration = await db
    .selectFrom("companyIntegration")
    .select("active")
    .where("companyId", "=", companyId)
    .where("id", "=", "sae")
    .executeTakeFirst();
  return integration?.active === true;
}

/** Reads all requested SAE facts in one statement, without widening order access. */
export async function getSaeQueueEligibility(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  orderIds: string[]
) {
  const result = await sql<{ order_id: string | null; state: string }>`
    SELECT order_id, state FROM service_sae_eligibility_bulk(
      ${companyId}, ARRAY[NULL]::text[] || ${orderIds}::text[]
    )
  `.execute(db);
  if (result.rows.find((row) => row.order_id === null)?.state !== "ready")
    return null;
  return new Map(
    result.rows.flatMap((row) =>
      row.order_id
        ? [
            [
              row.order_id,
              row.state === "unknown" ? null : row.state === "eligible"
            ] as const
          ]
        : []
    )
  );
}

/** How many visits are in each state. */
export async function countServiceVisits(
  db: Kysely<KyselyDatabase>,
  companyId: string
): Promise<Partial<Record<VisitStatus, number>>> {
  const rows = await db
    .selectFrom("serviceVisit")
    .select(["status", (eb) => eb.fn.countAll<string>().as("total")])
    .where("companyId", "=", companyId)
    .groupBy("status")
    .execute();
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.total)]));
}

/** The groups a crew can be made of: the company's own, not the system's. */
export async function getCrewGroups(client: Client, companyId: string) {
  return fetchAllRecords(() =>
    client
      .from("group")
      .select("id, name")
      .eq("companyId", companyId)
      .eq("isIdentityGroup", false)
      .eq("isCustomerOrgGroup", false)
      .eq("isCustomerTypeGroup", false)
      .eq("isSupplierOrgGroup", false)
      .eq("isSupplierTypeGroup", false)
      .order("name", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** The people of each crew, as the caller may read them. */
export async function getMembersOfCrews(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  crews: { id: string; groupId: string | null }[]
) {
  const allowed = new Set(crews.map((crew) => crew.id));
  const members = await getCrewMembers(db, companyId);
  return {
    data: members.filter((member) => allowed.has(member.crewId)),
    error: null
  };
}

/** Who is in each crew. */
export async function getCrewMembers(
  db: Kysely<KyselyDatabase>,
  companyId: string
): Promise<{ crewId: string; userId: string }[]> {
  const rows = await sql<{
    crewId: string;
    userId: string;
  }>`SELECT c.id AS "crewId", member.id AS "userId"
    FROM crew c CROSS JOIN LATERAL public.service_visit_crew_member_ids(${companyId}, c.id) member(id)
    JOIN "userToCompany" u ON u."userId"=member.id AND u."companyId"=c."companyId" AND u.role='employee'
    WHERE c."companyId"=${companyId} ORDER BY c.id, member.id`.execute(db);
  return rows.rows;
}

/** The ids of the crews a person belongs to. */
export async function getCrewIdsOfUser(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  userId: string
): Promise<string[]> {
  const rows = await sql<{
    id: string;
  }>`SELECT c.id FROM crew c WHERE c."companyId"=${companyId} AND c.active
    AND EXISTS (SELECT 1 FROM "userToCompany" u WHERE u."companyId"=c."companyId" AND u."userId"=${userId} AND u.role='employee')
    AND ${userId} IN (SELECT public.service_visit_crew_member_ids(${companyId}, c.id)) ORDER BY c.id`.execute(
    db
  );
  return rows.rows.map((row) => row.id);
}

type VisitResult<T> = { ok: true; value: T } | { ok: false; reason: string };

/** A rule of the database is an answer; anything else is a failure. */
async function visitWrite<T>(
  db: Kysely<KyselyDatabase>,
  write: (trx: Transaction<KyselyDatabase>) => Promise<T>
): Promise<VisitResult<T>> {
  try {
    return { ok: true, value: await db.transaction().execute(write) };
  } catch (error) {
    if (error instanceof Error && visitRefusalCode(error.message))
      return { ok: false, reason: error.message };
    throw error;
  }
}

/** Recheck the assigned crew while committing a field report. */
export async function reportFieldVisit(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    userId: string;
    from: VisitStatus;
    step: "start" | "arrive" | "finish" | "notDone";
    reason: string | null;
  }
): Promise<VisitResult<{ updated: boolean }>> {
  return visitWrite(db, async (trx) => {
    const result = await sql<{
      updated: boolean;
    }>`SELECT public.service_visit_field_action(
      ${args.companyId}, ${args.serviceVisitId}, ${args.userId}, 'report',
      ${JSON.stringify({ from: args.from, step: args.step, reason: args.reason })}::jsonb, true
    ) AS updated`.execute(trx);
    return { updated: result.rows[0]?.updated === true };
  });
}

/** The types a company starts with, once. */
export async function seedVisitTypes(
  db: Kysely<KyselyDatabase>,
  args: { companyId: string; userId: string }
): Promise<void> {
  const any = await db
    .selectFrom("serviceVisitType")
    .select("id")
    .where("companyId", "=", args.companyId)
    .limit(1)
    .executeTakeFirst();
  if (any) return;
  await db
    .insertInto("serviceVisitType")
    .values(
      defaultVisitTypes.map((type) => ({
        ...type,
        companyId: args.companyId,
        createdBy: args.userId
      }))
    )
    .onConflict((conflict) =>
      conflict.columns(["name", "companyId"]).doNothing()
    )
    .execute();
}

export type VisitInsert = {
  visitTypeId: string;
  customerId: string;
  customerLocationId: string | null;
  customerContactId: string | null;
  visitDate: string;
  slot: VisitSlot;
  crewId: string | null;
  salesOrderId: string | null;
  billable: boolean;
  notes: string | null;
  destination?: string | null;
  rescheduledFromId?: string | null;
};

/** Shared insertion body for callers that already own a transaction. */
async function insertVisitInTransaction(
  trx: Transaction<KyselyDatabase>,
  args: {
    companyId: string;
    userId: string;
    visit: VisitInsert;
    waits: boolean;
    requestNotes: string | null;
  }
): Promise<{ id: string; waits: boolean }> {
  const inserted = await trx
    .insertInto("serviceVisit")
    .values({
      ...args.visit,
      companyId: args.companyId,
      createdBy: args.userId
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const id = inserted.id as string;
  if (args.waits) {
    await trx
      .insertInto("approvalRequest")
      .values({
        documentType: "serviceVisit",
        documentId: id,
        companyId: args.companyId,
        requestedBy: args.userId,
        createdBy: args.userId,
        requestNotes: args.requestNotes,
        status: "Pending"
      })
      .execute();
  } else {
    await trx
      .updateTable("serviceVisit")
      .set({ status: "Scheduled", updatedBy: args.userId })
      .where("id", "=", id)
      .where("companyId", "=", args.companyId)
      .where("status", "=", "Pending")
      .execute();
  }
  return { id, waits: args.waits };
}

/**
 * Inserts a visit. Its authorization is requested when the company asks for
 * one; without a rule the visit is scheduled at once.
 */
export async function insertServiceVisit(
  ctx: ServiceContext,
  visit: VisitInsert,
  requestNotes: string | null = null
): Promise<VisitResult<{ id: string; waits: boolean }>> {
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const waits = await isApprovalRequired(
    ctx.asSystem.supabase,
    "serviceVisit",
    companyId
  );
  const written = await visitWrite(ctx.asSystem.pg, (trx) =>
    insertVisitInTransaction(trx, {
      companyId,
      userId,
      visit,
      waits,
      requestNotes
    })
  );
  if (written.ok && waits) await notifyVisitApprovers(ctx, written.value.id);
  return written;
}

export async function notifyVisitApprovers(
  ctx: ServiceContext,
  serviceVisitId: string
): Promise<void> {
  try {
    const rule = await getApprovalRuleByAmount(
      ctx.asSystem.supabase,
      "serviceVisit",
      ctx.company.id
    );
    if (rule.error) {
      logger.error("Failed to resolve service visit approval rule", {
        error: rule.error
      });
      return;
    }
    if (!rule.data) return;
    const userIds = await getApproverUserIdsForRule(
      ctx.asSystem.supabase,
      rule.data
    );
    await notifyVisit(
      ctx,
      NotificationEvent.ApprovalRequested,
      serviceVisitId,
      userIds
    );
  } catch (error) {
    logger.error("Failed to resolve service visit approvers", { error });
  }
}

/** The notice is best effort: what was written stands. */
export async function notifyVisit(
  ctx: ServiceContext,
  event:
    | NotificationEvent.ApprovalRequested
    | NotificationEvent.ApprovalApproved
    | NotificationEvent.ApprovalRejected,
  serviceVisitId: string,
  userIds: string[]
): Promise<void> {
  const others = [...new Set(userIds)].filter((id) => id !== ctx.auditUserId);
  if (others.length === 0) return;
  try {
    await trigger("notify", {
      event,
      companyId: ctx.company.id,
      documentId: serviceVisitId,
      documentType: "serviceVisit",
      recipient: { type: "users", userIds: others },
      from: ctx.auditUserId
    });
  } catch (error) {
    logger.error("Failed to notify a service visit", { error });
  }
}

/** The people of the crew of a visit. */
export async function getVisitCrewUserIds(
  db: Kysely<KyselyDatabase>,
  companyId: string,
  serviceVisitId: string
): Promise<string[]> {
  const rows = await sql<{ id: string }>`SELECT member.id FROM "serviceVisit" v
    CROSS JOIN LATERAL public.service_visit_crew_member_ids(${companyId}, v."crewId") member(id)
    JOIN "userToCompany" u ON u."userId"=member.id AND u."companyId"=v."companyId" AND u.role='employee'
    WHERE v.id=${serviceVisitId} AND v."companyId"=${companyId} ORDER BY member.id`.execute(
    db
  );
  return rows.rows.map((row) => row.id);
}

/** Decides the waiting request of a visit, which moves the visit with it. */
export async function decideServiceVisitRequest(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    decision: "Approved" | "Rejected";
    notes: string | null;
    userId: string;
  }
): Promise<VisitResult<{ requestedBy: string | null }>> {
  const refused = (reason: string) => ({ ok: false as const, reason });
  const request = await db
    .selectFrom("approvalRequest")
    .select(["id", "requestedBy"])
    .where("companyId", "=", args.companyId)
    .where("documentType", "=", "serviceVisit")
    .where("documentId", "=", args.serviceVisitId)
    .where("status", "=", "Pending")
    .executeTakeFirst();
  if (!request?.id)
    return refused("VISIT_NO_REQUEST: there is nothing to decide");
  const decide = args.decision === "Approved" ? approveRequest : rejectRequest;
  const result = await decide(
    db,
    request.id,
    args.userId,
    args.notes ?? undefined
  );
  if (result.error) return refused(result.error.message);
  return { ok: true, value: { requestedBy: request.requestedBy } };
}

/** Moves a visit; the database refuses what its state does not allow. */
export async function updateServiceVisit(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    userId: string;
    expectedStatus?: VisitStatus;
    expectedNotes?: string | null;
    set: {
      status?: VisitStatus;
      reason?: string | null;
      crewId?: string | null;
      notes?: string | null;
      comment?: string | null;
      rating?: number | null;
      arrivedAt?: string;
      startedAt?: string;
      finishedAt?: string;
      validatedBy?: string;
      validatedAt?: string;
      customerConfirmedAt?: string;
      serviceJobId?: string;
    };
  }
): Promise<VisitResult<{ updated: boolean }>> {
  return visitWrite(db, async (trx) => {
    let query = trx
      .updateTable("serviceVisit")
      .set({
        ...args.set,
        updatedBy: args.userId,
        updatedAt: datetime.timestamp()
      })
      .where("id", "=", args.serviceVisitId)
      .where("companyId", "=", args.companyId);
    if (args.expectedStatus)
      query = query.where("status", "=", args.expectedStatus);
    if (args.expectedNotes !== undefined)
      query =
        args.expectedNotes === null
          ? query.where("notes", "is", null)
          : query.where("notes", "=", args.expectedNotes);
    if (args.set.arrivedAt !== undefined)
      query = query.where("arrivedAt", "is", null);
    const moved = await query.executeTakeFirst();
    return { updated: Number(moved.numUpdatedRows) > 0 };
  });
}

/** Records one checklist decision under the visit and membership guards. */
export async function markServiceVisitChecklist(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    userId: string;
    position: number;
    checked: boolean;
  }
): Promise<VisitResult<null>> {
  return visitWrite(db, async (trx) => {
    await sql`SELECT public.service_visit_mark_checklist(${args.companyId}, ${args.serviceVisitId},
      ${args.position}, ${args.checked}, ${args.userId})`.execute(trx);
    return null;
  });
}

/** Withdraws a visit that still waits, with its request. */
export async function withdrawServiceVisit(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    userId: string;
    reason: string;
  }
): Promise<VisitResult<null>> {
  return visitWrite(db, async (trx) => {
    await trx
      .updateTable("approvalRequest")
      .set({ status: "Cancelled", updatedBy: args.userId })
      .where("companyId", "=", args.companyId)
      .where("documentType", "=", "serviceVisit")
      .where("documentId", "=", args.serviceVisitId)
      .where("status", "=", "Pending")
      .execute();
    const cancelled = await trx
      .updateTable("serviceVisit")
      .set({
        status: "Cancelled",
        reason: args.reason,
        updatedBy: args.userId
      })
      .where("id", "=", args.serviceVisitId)
      .where("companyId", "=", args.companyId)
      .where("status", "in", ["Pending", "Scheduled"])
      .executeTakeFirst();
    if (Number(cancelled.numUpdatedRows) === 0)
      throw new Error("VISIT_TRANSITION: only an open visit is cancelled");
    return null;
  });
}

/** Asks to cancel a scheduled visit; the approver decides. */
export async function requestVisitCancellation(
  ctx: ServiceContext,
  serviceVisitId: string,
  reason: string
) {
  return createApprovalRequest(ctx.asSystem.supabase, {
    documentType: "serviceVisit",
    documentId: serviceVisitId,
    companyId: ctx.company.id,
    requestedBy: ctx.auditUserId,
    createdBy: ctx.auditUserId,
    requestNotes: reason
  });
}

export async function saveVisitPiece(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    userId: string;
    id?: string;
    expectedVersion?: number;
    piece: {
      label: string;
      area: string | null;
      width: number;
      height: number;
      salesOrderLineId: string | null;
    };
  }
): Promise<VisitResult<{ id: string | null }>> {
  return visitWrite(db, async (trx) => {
    if (args.id) {
      if (args.expectedVersion === undefined)
        throw new Error("VISIT_PIECE_CHANGED: a piece version is required");
      const updated = await trx
        .updateTable("serviceVisitPiece")
        .set({
          ...args.piece,
          updatedBy: args.userId,
          updatedAt: datetime.timestamp()
        })
        .where("id", "=", args.id)
        .where("serviceVisitId", "=", args.serviceVisitId)
        .where("companyId", "=", args.companyId)
        .where("version", "=", args.expectedVersion)
        .executeTakeFirst();
      return { id: Number(updated.numUpdatedRows) > 0 ? args.id : null };
    }
    const inserted = await trx
      .insertInto("serviceVisitPiece")
      .values({
        ...args.piece,
        serviceVisitId: args.serviceVisitId,
        companyId: args.companyId,
        createdBy: args.userId
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    return { id: inserted.id as string };
  });
}

export async function deleteVisitPiece(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    id: string;
    expectedVersion: number;
  }
): Promise<VisitResult<{ deleted: boolean }>> {
  return visitWrite(db, async (trx) => {
    const deleted = await trx
      .deleteFrom("serviceVisitPiece")
      .where("id", "=", args.id)
      .where("serviceVisitId", "=", args.serviceVisitId)
      .where("companyId", "=", args.companyId)
      .where("version", "=", args.expectedVersion)
      .executeTakeFirst();
    return { deleted: Number(deleted.numDeletedRows) > 0 };
  });
}

/** The lines of an order, to link a piece to what was sold. */
export async function getVisitOrderLines(
  client: Client,
  companyId: string,
  salesOrderId: string
) {
  return fetchAllRecords(() =>
    client
      .from("salesOrderLine")
      .select("id, description, saleQuantity")
      .eq("companyId", companyId)
      .eq("salesOrderId", salesOrderId)
      .order("createdAt", { ascending: true })
      .order("id", { ascending: true })
  );
}

/** Opens the service job of a billable visit, once. */
export async function openVisitJob(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    serviceVisitId: string;
    locationId: string;
    userId: string;
  }
): Promise<VisitResult<{ serviceJobId: string }>> {
  return visitWrite(db, async (trx) => {
    const visit = await trx
      .selectFrom("serviceVisit")
      .selectAll()
      .where("id", "=", args.serviceVisitId)
      .where("companyId", "=", args.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!visit) throw new Error("VISIT_NOT_FOUND: the visit does not exist");
    if (!visit.billable) {
      throw new Error("VISIT_NOT_BILLABLE: only a billable visit opens a job");
    }
    if (visit.serviceJobId) return { serviceJobId: visit.serviceJobId };
    const job = await trx
      .insertInto("serviceJob")
      .values({
        serviceJobId: await getNextSequence(trx, "serviceJob", args.companyId),
        customerId: visit.customerId,
        customerLocationId: visit.customerLocationId,
        customerContactId: visit.customerContactId,
        locationId: args.locationId,
        workSite: "Customer Site",
        dueDate: visit.visitDate,
        problem: visit.notes
          ? JSON.stringify(problemDocument(visit.notes))
          : null,
        companyId: args.companyId,
        createdBy: args.userId
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const serviceJobId = job.id as string;
    await trx
      .updateTable("serviceVisit")
      .set({ serviceJobId, updatedBy: args.userId })
      .where("id", "=", args.serviceVisitId)
      .where("companyId", "=", args.companyId)
      .execute();
    return { serviceJobId };
  });
}

/** Identity returned by resolveLegacyVisitCustomer after verifying the token. */
type LegacyVisitCustomer = Extract<
  Awaited<ReturnType<typeof resolveLegacyVisitCustomer>>,
  { ok: true }
>;

/**
 * Lock and recheck the Carbon side of an already verified legacy identity.
 * Legacy token verification and the active-client lookup remain mandatory on
 * every call. The reconciliation tables are service-only and unique.
 */
async function lockLegacyVisitCustomer(
  trx: Transaction<KyselyDatabase>,
  actor: LegacyVisitCustomer
): Promise<boolean> {
  // Account deletion cascades to the identity mapping; lock the account first
  // so deactivation and request creation cannot hold them in reverse order.
  const membership = await sql`SELECT "userId" FROM "userToCompany"
    WHERE "userId" = ${actor.userId} AND "companyId" = ${actor.companyId} AND role = 'customer' FOR SHARE`.execute(
    trx
  );
  if (membership.rows.length !== 1) return false;
  const account = await sql`SELECT id FROM "customerAccount"
    WHERE id = ${actor.userId} AND "companyId" = ${actor.companyId}
      AND "customerId" = ${actor.customerId} AND active FOR SHARE`.execute(trx);
  if (account.rows.length !== 1) return false;
  const customer = await sql`SELECT id FROM "customer"
    WHERE id = ${actor.customerId} AND "companyId" = ${actor.companyId} FOR SHARE`.execute(
    trx
  );
  if (customer.rows.length !== 1) return false;
  const mapping = await sql`SELECT id FROM "serviceVisitLegacyCustomer"
    WHERE "legacyCompanyId" = ${actor.legacyCompanyId}::uuid
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} FOR SHARE`.execute(
    trx
  );
  const identity = await sql`SELECT id FROM "serviceVisitLegacyIdentity"
    WHERE "legacyCompanyId" = ${actor.legacyCompanyId}::uuid
      AND "legacyUserId" = ${actor.legacyUserId}::uuid AND "legacyClientId" = ${actor.legacyClientId}::uuid
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} AND "userId" = ${actor.userId} FOR SHARE`.execute(
    trx
  );
  return mapping.rows.length === 1 && identity.rows.length === 1;
}

/** Read a copied attachment only through the verified original requester. */
export async function readLegacyCustomerVisitAttachment(
  db: Kysely<KyselyDatabase>,
  carbon: SupabaseClient,
  actor: LegacyVisitCustomer,
  raw: { requestId: string; attachmentId: string }
) {
  if (
    !z.uuid().safeParse(raw.requestId).success ||
    !z.uuid().safeParse(raw.attachmentId).success
  )
    return null;
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor))) return null;
    const found = await sql<{
      requestId: string;
      copyId: string;
    }>`SELECT r.id AS "requestId", c.id AS "copyId"
      FROM "serviceVisitRequest" r
      JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
      JOIN "serviceVisitSourceAttachment" a ON a."requestId"=r.id AND a."companyId"=r."companyId" AND a."customerId"=r."customerId"
      JOIN "serviceVisitSourceAttachmentCopy" c ON c."sourceAttachmentId"=a.id AND c."requestId"=r.id AND c."companyId"=r."companyId" AND c."customerId"=r."customerId"
      WHERE r."companyId"=${actor.companyId} AND r."customerId"=${actor.customerId} AND r."requesterType"='customer'
        AND r."requesterId"=${actor.legacyClientId} AND m."externalRequestId"=${raw.requestId}::uuid
        AND a."sourceAttachmentId"=${raw.attachmentId}::uuid
        AND a."legacyCompanyId"=${actor.legacyCompanyId}::uuid AND a."legacyClientId"=${actor.legacyClientId}::uuid
      FOR SHARE OF r, m, a, c`.execute(trx);
    if (found.rows.length !== 1) return null;
    return readOfficeVisitRequestAttachment(
      carbon,
      actor.companyId,
      found.rows[0].requestId,
      found.rows[0].copyId
    );
  });
}

/** Return null only when this key was not found in the frozen source. */
async function findHistoricalRequestReplay(
  trx: Transaction<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  key: string,
  payload: string
) {
  const historical = await sql<{
    externalId: string;
  }>`SELECT "externalRequestId"::text AS "externalId"
    FROM "serviceVisitLegacyRequestSnapshot" WHERE "companyId"=${actor.companyId}
      AND "customerId"=${actor.customerId} AND "legacyCompanyId"=${actor.legacyCompanyId}::uuid
      AND snapshot->>'source'='customer' AND snapshot->>'requester_kind'='customer'
      AND snapshot->>'requester_id'=${actor.legacyClientId} AND snapshot->>'idempotency_key'=${key}
    LIMIT 2 FOR SHARE`.execute(trx);
  if (!historical.rows.length) return null;
  const source = historical.rows[0];
  if (historical.rows.length !== 1 || !source)
    return { ok: false as const, reason: "unavailable" as const };
  const existing = await sql<{
    matches: boolean;
    result: { id: string; idempotencyKey: string };
  }>`
    SELECT c.payload=${payload}::jsonb AS matches,c.result FROM "serviceVisitRequestCommand" c
    JOIN "serviceVisitRequest" r ON r.id=c."requestId" AND r."companyId"=c."companyId" AND r."customerId"=${actor.customerId}
    JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
      AND m."externalRequestId"=${source.externalId}::uuid
    WHERE c."companyId"=${actor.companyId} AND c."actorType"='customer' AND c."actorId"=${actor.legacyClientId}
      AND c.operation='submit' AND c."idempotencyKey"=${key} FOR SHARE OF c,r,m`.execute(
    trx
  );
  const command = existing.rows[0];
  if (
    existing.rows.length !== 1 ||
    !command ||
    command.result?.id?.toLowerCase() !== source.externalId.toLowerCase()
  )
    return { ok: false as const, reason: "unavailable" as const };
  return command.matches
    ? { ok: true as const, ...command.result }
    : { ok: false as const, reason: "conflict" as const };
}

/** Record a customer's change request without changing the booked visit. */
export async function createLegacyCustomerVisitChangeRequest(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  raw: unknown
) {
  const parsed = legacyCustomerVisitChangeValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  const input = parsed.data;
  const payload = JSON.stringify(input);
  const windows = input.kind === "reschedule" ? input.preferredWindows : [];
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor)))
      return { ok: false as const, reason: "forbidden" as const };
    await lockCustomerRequestKeys(trx, [input.idempotencyKey]);
    if (await hasForeignCustomerRequestKey(trx, actor, input.idempotencyKey))
      return { ok: false as const, reason: "conflict" as const };
    const historical = await findHistoricalRequestReplay(
      trx,
      actor,
      input.idempotencyKey,
      payload
    );
    if (historical) return historical;
    const previous = await sql<{
      matches: boolean;
      result: { id: string; idempotencyKey: string };
    }>`
      SELECT payload=${payload}::jsonb AS matches, result FROM "serviceVisitRequestCommand"
      WHERE "companyId"=${actor.companyId} AND "actorType"='customer' AND "actorId"=${actor.legacyClientId}
        AND operation='submit' AND "idempotencyKey"=${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length)
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };

    const candidate = await sql<{
      visitId: string;
    }>`SELECT "serviceVisitId" AS "visitId"
      FROM "serviceVisitReservation" WHERE "companyId"=${actor.companyId}
        AND integration='legacy-citas' AND "externalId"=${input.bookingId}::uuid`.execute(
      trx
    );
    if (candidate.rows.length !== 1 || !candidate.rows[0])
      return { ok: false as const, reason: "validation" as const };
    // Visit transitions update the reservation; acquire the visit first.
    const visits = await sql<{
      id: string;
      visitTypeId: string;
      customerLocationId: string | null;
      customerContactId: string | null;
      salesOrderId: string | null;
    }>`
      SELECT id,"visitTypeId","customerLocationId","customerContactId","salesOrderId"
      FROM "serviceVisit" WHERE id=${candidate.rows[0].visitId} AND "companyId"=${actor.companyId}
        AND "customerId"=${actor.customerId} AND status='Scheduled' FOR SHARE`.execute(
      trx
    );
    const visit = visits.rows[0];
    if (visits.rows.length !== 1 || !visit || !visit.customerLocationId)
      return { ok: false as const, reason: "validation" as const };
    const bookings = await sql<{
      id: string;
    }>`SELECT id FROM "serviceVisitReservation"
      WHERE "companyId"=${actor.companyId} AND "serviceVisitId"=${visit.id} AND integration='legacy-citas'
        AND "externalId"=${input.bookingId}::uuid AND status IN ('scheduled','dispatched') FOR SHARE`.execute(
      trx
    );
    if (bookings.rows.length !== 1 || !bookings.rows[0])
      return { ok: false as const, reason: "validation" as const };
    const appointment = await sql<{
      quoteId: string | null;
    }>`SELECT a."quoteId" FROM "serviceVisitLegacyAppointment" a
      WHERE a."companyId"=${actor.companyId}
        AND a."externalId"=public.service_visit_legacy_appointment_id(${actor.companyId},${visit.id}) FOR SHARE`.execute(
      trx
    );
    if (appointment.rows.length !== 1)
      return { ok: false as const, reason: "unavailable" as const };

    const externalId = crypto.randomUUID();
    const inserted = await sql<{ id: string }>`INSERT INTO "serviceVisitRequest"
      ("companyId","customerId","visitTypeId","requestType",source,"requesterType","requesterId",
       "customerLocationId","customerContactId","salesOrderId","quoteId",description,"targetReservationId",
       "idempotencyKey","requestPayload","createdBy")
      VALUES (${actor.companyId},${actor.customerId},${visit.visitTypeId},${input.kind},'customer','customer',${actor.legacyClientId},
       ${visit.customerLocationId},${visit.customerContactId},${visit.salesOrderId},${appointment.rows[0].quoteId},${input.reason},${bookings.rows[0].id},
       ${input.idempotencyKey},${payload}::jsonb,${actor.userId}) RETURNING id`.execute(
      trx
    );
    const requestId = inserted.rows[0].id;
    await sql`INSERT INTO "serviceVisitRequestWindow" ("companyId","requestId",rank,"startsAt","endsAt",timezone,"createdBy")
      SELECT ${actor.companyId},${requestId},w.rank,w."startsAt",w."endsAt",w.timezone,${actor.userId}
      FROM jsonb_to_recordset(${JSON.stringify(windows)}::jsonb) AS w(rank smallint,"startsAt" timestamptz,"endsAt" timestamptz,timezone text)`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId","requestId","externalRequestId","createdBy")
      VALUES (${actor.companyId},${requestId},${externalId}::uuid,${actor.userId})`.execute(
      trx
    );
    const result = { id: externalId, idempotencyKey: input.idempotencyKey };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${actor.companyId},${requestId},'customer',${actor.legacyClientId},'submit',${input.idempotencyKey},
        ${payload}::jsonb,${JSON.stringify(result)}::jsonb,${actor.userId}) RETURNING id`.execute(
      trx
    );
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId","requestId","commandId","eventType","toStatus",version,"createdBy")
      VALUES (${actor.companyId},${requestId},${command.rows[0].id},${input.kind + "_requested"},'submitted',0,${actor.userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
      VALUES (${actor.companyId},${event.rows[0].id},'internal','citas_operations',${actor.userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  });
}

/**
 * Persist an initial customer request and its preferred windows atomically.
 * This internal building block is not a public boundary: its caller must
 * verify the legacy token immediately before entering it and resolve all
 * submitted external IDs to Carbon entities first.
 */
export async function createLegacyCustomerVisitRequest(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  raw: unknown
): Promise<
  | { ok: true; id: string; idempotencyKey: string }
  | {
      ok: false;
      reason:
        | "forbidden"
        | "validation"
        | "conflict"
        | "tooEarly"
        | "unavailable";
    }
> {
  return db
    .transaction()
    .execute((trx) =>
      createLegacyCustomerVisitRequestInTransaction(trx, actor, raw)
    );
}

async function createLegacyCustomerVisitRequestInTransaction(
  trx: Transaction<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  raw: unknown,
  sourcePayload?: string
): Promise<
  | { ok: true; id: string; idempotencyKey: string }
  | {
      ok: false;
      reason:
        | "forbidden"
        | "validation"
        | "conflict"
        | "tooEarly"
        | "unavailable";
    }
> {
  const parsed = legacyCustomerVisitRequestValidator.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "validation" };
  const input = parsed.data;
  let payload: string;
  let windows: string;
  try {
    payload = JSON.stringify(input);
    windows = JSON.stringify(input.preferredWindows);
  } catch {
    return { ok: false, reason: "validation" };
  }
  const commandPayload = sourcePayload ?? payload;
  if (!(await lockLegacyVisitCustomer(trx, actor))) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  // All callers of this operation use the same transaction-scoped key; a
  // simultaneous replay waits until the original commit or rollback.
  await lockCustomerRequestKeys(trx, [input.idempotencyKey]);
  if (await hasForeignCustomerRequestKey(trx, actor, input.idempotencyKey))
    return { ok: false as const, reason: "conflict" as const };
  // The legacy row may have lost parts of the original command. Never create
  // a second request or claim a mismatch when the evidence is insufficient.
  const historical = await findHistoricalRequestReplay(
    trx,
    actor,
    input.idempotencyKey,
    commandPayload
  );
  if (historical) return historical;
  const existing = await sql<{
    matches: boolean;
    result: { id: string; idempotencyKey: string };
  }>`
      SELECT payload = ${commandPayload}::jsonb AS matches, result
      FROM "serviceVisitRequestCommand"
      WHERE "companyId" = ${actor.companyId} AND "actorType" = 'customer'
        AND "actorId" = ${actor.legacyClientId} AND operation = 'submit'
        AND "idempotencyKey" = ${input.idempotencyKey}`.execute(trx);
  if (existing.rows.length) {
    return existing.rows[0].matches
      ? { ok: true as const, ...existing.rows[0].result }
      : { ok: false as const, reason: "conflict" as const };
  }
  const type = await sql`SELECT id FROM "serviceVisitType"
      WHERE id = ${input.visitTypeId} AND "companyId" = ${actor.companyId} AND active FOR SHARE`.execute(
    trx
  );
  if (type.rows.length !== 1)
    return { ok: false as const, reason: "validation" as const };
  if (input.salesOrderId) {
    // Visit creation locks the same order through service_visit_guard.
    const order = await sql`SELECT id FROM "salesOrder"
        WHERE id = ${input.salesOrderId} AND "companyId" = ${actor.companyId}
          AND "customerId" = ${actor.customerId} FOR UPDATE`.execute(trx);
    if (order.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
  }
  if (input.customerLocationId) {
    const site = await sql`SELECT id FROM "customerLocation"
        WHERE id = ${input.customerLocationId} AND "companyId" = ${actor.companyId}
          AND "customerId" = ${actor.customerId} FOR SHARE`.execute(trx);
    if (site.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
  }
  if (input.customerContactId) {
    const contact = await sql`SELECT id FROM "customerContact"
        WHERE id = ${input.customerContactId} AND "companyId" = ${actor.companyId}
          AND "customerId" = ${actor.customerId} FOR SHARE`.execute(trx);
    if (contact.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
  }
  if (input.quoteId) {
    const quote = await sql`SELECT id FROM "quote"
        WHERE id = ${input.quoteId} AND "companyId" = ${actor.companyId}
          AND "customerId" = ${actor.customerId} FOR SHARE`.execute(trx);
    if (quote.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
  }
  // Legacy customer requests start on or after the third following weekday
  // in Mexico City. The clock is read once by this database transaction.
  const tooEarly = await sql<{ invalid: boolean }>`
      SELECT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(${windows}::jsonb) AS w("startsAt" timestamptz)
        WHERE (w."startsAt" AT TIME ZONE 'America/Mexico_City')::date < (
          SELECT day FROM (
            SELECT ((CURRENT_TIMESTAMP AT TIME ZONE 'America/Mexico_City')::date + n)::date AS day
            FROM generate_series(1, 7) AS n
          ) d WHERE EXTRACT(ISODOW FROM day) <= 5 ORDER BY day OFFSET 2 LIMIT 1
        )
      ) AS invalid`.execute(trx);
  if (!tooEarly.rows[0])
    return { ok: false as const, reason: "validation" as const };
  if (tooEarly.rows[0].invalid)
    return { ok: false as const, reason: "tooEarly" as const };

  const externalId = crypto.randomUUID();
  const inserted = await sql<{ id: string }>`INSERT INTO "serviceVisitRequest"
      ("companyId", "customerId", "visitTypeId", "requestType", source, "sourceRef",
       "requesterType", "requesterId", "customerLocationId", "locationDraft", "customerContactId",
       "salesOrderId", "quoteId", description, context, "idempotencyKey", "requestPayload", "createdBy")
      VALUES (${actor.companyId}, ${actor.customerId}, ${input.visitTypeId}, 'initial', 'customer', ${input.sourceRef},
       'customer', ${actor.legacyClientId}, ${input.customerLocationId}, ${input.locationDraft === null ? null : JSON.stringify(input.locationDraft)}::jsonb,
       ${input.customerContactId}, ${input.salesOrderId}, ${input.quoteId}, ${input.description},
       ${JSON.stringify(input.context)}::jsonb, ${input.idempotencyKey}, ${payload}::jsonb, ${actor.userId})
      RETURNING id`.execute(trx);
  const requestId = inserted.rows[0].id;
  if (input.locationDraft !== null) {
    // A draft has its own stable public UUID; it is created with the request
    // so a retry cannot leave an orphan or invent a different worksite ID.
    const draft = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitLegacyDraftWorksite"
      ("companyId", "customerId", "externalId", origin, snapshot, "createdBy")
      VALUES (${actor.companyId}, ${actor.customerId}, gen_random_uuid(), 'carbon', ${JSON.stringify(input.locationDraft)}::jsonb, ${actor.userId})
      RETURNING id`.execute(trx);
    await sql`INSERT INTO "serviceVisitLegacyRequestWorksite"
      ("companyId", "customerId", "requestId", "draftWorksiteId", "createdBy")
      VALUES (${actor.companyId}, ${actor.customerId}, ${requestId}, ${draft.rows[0].id}, ${actor.userId})`.execute(
      trx
    );
  }
  await sql`INSERT INTO "serviceVisitRequestWindow"
      ("companyId", "requestId", rank, "startsAt", "endsAt", timezone, "createdBy")
      SELECT ${actor.companyId}, ${requestId}, w.rank, w."startsAt", w."endsAt", w.timezone, ${actor.userId}
      FROM jsonb_to_recordset(${windows}::jsonb)
        AS w(rank smallint, "startsAt" timestamptz, "endsAt" timestamptz, timezone text)`.execute(
    trx
  );
  await sql`INSERT INTO "serviceVisitLegacyRequest"
      ("companyId", "requestId", "externalRequestId", "createdBy")
      VALUES (${actor.companyId}, ${requestId}, ${externalId}::uuid, ${actor.userId})`.execute(
    trx
  );
  const result = { id: externalId, idempotencyKey: input.idempotencyKey };
  const command = await sql<{
    id: string;
  }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
      VALUES (${actor.companyId}, ${requestId}, 'customer', ${actor.legacyClientId}, 'submit', ${input.idempotencyKey},
       ${commandPayload}::jsonb, ${JSON.stringify(result)}::jsonb, ${actor.userId}) RETURNING id`.execute(
    trx
  );
  const event = await sql<{ id: string }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId", "requestId", "commandId", "eventType", "toStatus", version, "createdBy")
      VALUES (${actor.companyId}, ${requestId}, ${command.rows[0].id}, 'submitted', 'submitted', 0, ${actor.userId}) RETURNING id`.execute(
    trx
  );
  // These are the facts at submission, not a later reconstruction from the
  // mutable request. A missing location name remains null and blocks rendering.
  await sql`INSERT INTO "serviceVisitRequestNoticeSnapshot"
      ("companyId", "requestId", "eventId", facts, "sourceClaim", "createdBy")
      SELECT ${actor.companyId}, ${requestId}, ${event.rows[0].id},
        jsonb_build_object('typeName', t.name, 'worksiteName',
          CASE WHEN ${input.customerLocationId}::text IS NULL THEN ${input.locationDraft?.name ?? null}::text ELSE l.name END,
          'windows', ${windows}::jsonb),
        jsonb_build_object('sourceRef', ${input.sourceRef}::text, 'context', ${JSON.stringify(input.context)}::jsonb), ${actor.userId}
      FROM "serviceVisitType" t
      LEFT JOIN "customerLocation" l ON l.id=${input.customerLocationId} AND l."companyId"=${actor.companyId} AND l."customerId"=${actor.customerId}
      WHERE t.id=${input.visitTypeId} AND t."companyId"=${actor.companyId}`.execute(
    trx
  );
  await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId", "eventId", "recipientType", "recipientId", "createdBy")
      VALUES (${actor.companyId}, ${event.rows[0].id}, 'customer', ${actor.legacyClientId}, ${actor.userId}),
        (${actor.companyId}, ${event.rows[0].id}, 'internal', 'citas_operations', ${actor.userId})`.execute(
    trx
  );
  return { ok: true as const, ...result };
}

/** Map authenticated legacy identifiers under lock before writing the request. */
export async function createLegacyCustomerVisitRequestFromSource(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  raw: unknown
) {
  const parsed = legacyExternalCustomerVisitRequestValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  const input = parsed.data;
  if (input.companyId !== actor.legacyCompanyId)
    return { ok: false as const, reason: "forbidden" as const };
  let sourcePayload: string;
  try {
    sourcePayload = JSON.stringify(input);
  } catch {
    return { ok: false as const, reason: "validation" as const };
  }
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor)))
      return { ok: false as const, reason: "forbidden" as const };
    await lockCustomerRequestKeys(trx, [input.idempotencyKey]);
    if (await hasForeignCustomerRequestKey(trx, actor, input.idempotencyKey))
      return { ok: false as const, reason: "conflict" as const };
    const historical = await findHistoricalRequestReplay(
      trx,
      actor,
      input.idempotencyKey,
      sourcePayload
    );
    if (historical) return historical;
    const type = await sql<{
      visitTypeId: string;
    }>`SELECT "visitTypeId" FROM "serviceVisitLegacyType"
      WHERE "companyId" = ${actor.companyId} AND "externalCode" = ${input.type} `.execute(
      trx
    );
    if (type.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    const site = input.worksiteId
      ? await sql<{
          id: string;
        }>`SELECT "customerLocationId" AS id FROM "serviceVisitLegacyLocation"
      WHERE "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} AND "externalId" = ${input.worksiteId}::uuid `.execute(
          trx
        )
      : null;
    const contact = input.contactId
      ? await sql<{
          id: string;
        }>`SELECT "customerContactId" AS id FROM "serviceVisitLegacyContact"
      WHERE "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} AND "externalId" = ${input.contactId}::uuid `.execute(
          trx
        )
      : null;
    const order = input.orderId
      ? await sql<{
          id: string;
        }>`SELECT "salesOrderId" AS id FROM "serviceVisitLegacyOrder"
      WHERE "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} AND "externalId" = ${input.orderId}::uuid `.execute(
          trx
        )
      : null;
    const quote = input.quoteId
      ? await sql<{
          id: string;
        }>`SELECT "quoteId" AS id FROM "serviceVisitLegacyQuote"
      WHERE "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} AND "externalId" = ${input.quoteId}::uuid `.execute(
          trx
        )
      : null;
    if (
      (site && site.rows.length !== 1) ||
      (contact && contact.rows.length !== 1) ||
      (order && order.rows.length !== 1) ||
      (quote && quote.rows.length !== 1)
    )
      return { ok: false as const, reason: "validation" as const };
    // Reconciliation locks target first and mapping second. Discover IDs
    // optimistically, lock targets in the shared type→order order, then lock
    // and re-read every mapping before using it.
    const targetType =
      await sql`SELECT id FROM "serviceVisitType" WHERE id = ${type.rows[0].visitTypeId}
      AND "companyId" = ${actor.companyId} AND active FOR SHARE`.execute(trx);
    const targetOrder = order
      ? await sql`SELECT id FROM "salesOrder" WHERE id = ${order.rows[0].id}
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} FOR UPDATE`.execute(
          trx
        )
      : null;
    const targetSite = site
      ? await sql`SELECT id FROM "customerLocation" WHERE id = ${site.rows[0].id}
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} FOR SHARE`.execute(
          trx
        )
      : null;
    const targetContact = contact
      ? await sql`SELECT id FROM "customerContact" WHERE id = ${contact.rows[0].id}
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} FOR SHARE`.execute(
          trx
        )
      : null;
    const targetQuote = quote
      ? await sql`SELECT id FROM quote WHERE id = ${quote.rows[0].id}
      AND "companyId" = ${actor.companyId} AND "customerId" = ${actor.customerId} FOR SHARE`.execute(
          trx
        )
      : null;
    if (
      targetType.rows.length !== 1 ||
      (targetOrder && targetOrder.rows.length !== 1) ||
      (targetSite && targetSite.rows.length !== 1) ||
      (targetContact && targetContact.rows.length !== 1) ||
      (targetQuote && targetQuote.rows.length !== 1)
    )
      return { ok: false as const, reason: "validation" as const };
    const typeLocked =
      await sql`SELECT id FROM "serviceVisitLegacyType" WHERE "companyId" = ${actor.companyId}
      AND "externalCode" = ${input.type} AND "visitTypeId" = ${type.rows[0].visitTypeId} FOR SHARE`.execute(
        trx
      );
    const siteLocked = site
      ? await sql`SELECT id FROM "serviceVisitLegacyLocation" WHERE "companyId" = ${actor.companyId}
      AND "customerId" = ${actor.customerId} AND "externalId" = ${input.worksiteId}::uuid AND "customerLocationId" = ${site.rows[0].id} FOR SHARE`.execute(
          trx
        )
      : null;
    const contactLocked = contact
      ? await sql`SELECT id FROM "serviceVisitLegacyContact" WHERE "companyId" = ${actor.companyId}
      AND "customerId" = ${actor.customerId} AND "externalId" = ${input.contactId}::uuid AND "customerContactId" = ${contact.rows[0].id} FOR SHARE`.execute(
          trx
        )
      : null;
    const orderLocked = order
      ? await sql`SELECT id FROM "serviceVisitLegacyOrder" WHERE "companyId" = ${actor.companyId}
      AND "customerId" = ${actor.customerId} AND "externalId" = ${input.orderId}::uuid AND "salesOrderId" = ${order.rows[0].id} FOR SHARE`.execute(
          trx
        )
      : null;
    const quoteLocked = quote
      ? await sql`SELECT id FROM "serviceVisitLegacyQuote" WHERE "companyId" = ${actor.companyId}
      AND "customerId" = ${actor.customerId} AND "externalId" = ${input.quoteId}::uuid AND "quoteId" = ${quote.rows[0].id} FOR SHARE`.execute(
          trx
        )
      : null;
    if (
      typeLocked.rows.length !== 1 ||
      (siteLocked && siteLocked.rows.length !== 1) ||
      (contactLocked && contactLocked.rows.length !== 1) ||
      (orderLocked && orderLocked.rows.length !== 1) ||
      (quoteLocked && quoteLocked.rows.length !== 1)
    )
      return { ok: false as const, reason: "validation" as const };
    return createLegacyCustomerVisitRequestInTransaction(
      trx,
      actor,
      {
        visitTypeId: type.rows[0].visitTypeId,
        customerLocationId: site?.rows[0].id ?? null,
        locationDraft: input.locationDraft ?? null,
        customerContactId: contact?.rows[0].id ?? null,
        salesOrderId: order?.rows[0].id ?? null,
        quoteId: quote?.rows[0].id ?? null,
        description: input.description,
        preferredWindows: input.preferredWindows,
        sourceRef: input.sourceRef ?? null,
        idempotencyKey: input.idempotencyKey,
        context: input.context ?? {}
      },
      sourcePayload
    );
  });
}

/** Accept a customer cancellation, preserving Carbon's approval rule. */
export async function approveCustomerCancellation(
  ctx: ServiceContext,
  raw: unknown
) {
  const parsed = approveCustomerCancellationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !ctx.can({ "service.visits": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data,
    companyId = ctx.company.id,
    userId = ctx.actor.userId,
    payload = JSON.stringify(input);
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const membership =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId"=${companyId}
      AND "userId"=${userId} AND role='employee' FOR SHARE`.execute(trx);
    if (membership.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([companyId, "employee", userId, "approve_cancellation", input.idempotencyKey])}, 0))`.execute(
      trx
    );
    const previous = await sql<{
      matches: boolean;
      result: { requestId: string; version: number };
    }>`
      SELECT payload=${payload}::jsonb AS matches,result FROM "serviceVisitRequestCommand"
      WHERE "companyId"=${companyId} AND "actorType"='employee' AND "actorId"=${userId}
        AND operation='approve_cancellation' AND "idempotencyKey"=${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length)
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    const candidate = await sql<{ reservationId: string; visitId: string }>`
      SELECT b.id AS "reservationId",b."serviceVisitId" AS "visitId"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
      WHERE r.id=${input.requestId} AND r."companyId"=${companyId} AND r."requestType"='cancellation'`.execute(
      trx
    );
    if (candidate.rows.length !== 1 || !candidate.rows[0])
      return { ok: false as const, reason: "notFound" as const };
    const { visitId, reservationId } = candidate.rows[0];
    const pendingBefore =
      await sql`SELECT id FROM "approvalRequest" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' AND "documentId"=${visitId} AND status='Pending'`.execute(
        trx
      );
    if (pendingBefore.rows.length)
      return { ok: false as const, reason: "conflict" as const };
    const visits = await sql<{
      salesOrderId: string | null;
      customerId: string;
    }>`SELECT "salesOrderId","customerId"
      FROM "serviceVisit" WHERE id=${visitId} AND "companyId"=${companyId} AND status='Scheduled' FOR UPDATE`.execute(
      trx
    );
    const visit = visits.rows[0];
    if (visits.rows.length !== 1 || !visit)
      return { ok: false as const, reason: "conflict" as const };
    // Approval insertions lock the visit first; recheck after acquiring it.
    const pendingAfter =
      await sql`SELECT id FROM "approvalRequest" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' AND "documentId"=${visitId} AND status='Pending'`.execute(
        trx
      );
    if (pendingAfter.rows.length)
      return { ok: false as const, reason: "conflict" as const };
    if (visit.salesOrderId) {
      const order =
        await sql`SELECT id FROM "salesOrder" WHERE id=${visit.salesOrderId} AND "companyId"=${companyId} FOR UPDATE`.execute(
          trx
        );
      if (order.rows.length !== 1)
        return { ok: false as const, reason: "conflict" as const };
    }
    // Cancelling a Carbon visit touches every live reservation on it. Preserve
    // other legacy bookings until their shared appointment is reconciled.
    const activeBookings = await sql<{
      id: string;
    }>`SELECT id FROM "serviceVisitReservation"
      WHERE "companyId"=${companyId} AND "serviceVisitId"=${visitId}
        AND status IN ('tentative','scheduled','dispatched','traveling','on_site') ORDER BY id FOR UPDATE`.execute(
      trx
    );
    if (
      activeBookings.rows.length !== 1 ||
      activeBookings.rows[0].id !== reservationId
    )
      return { ok: false as const, reason: "unreconciled" as const };
    const bookings =
      await sql`SELECT id FROM "serviceVisitReservation" WHERE id=${reservationId} AND "companyId"=${companyId}
      AND "serviceVisitId"=${visitId} AND status IN ('scheduled','dispatched') AND version=${input.expectedBookingVersion} FOR UPDATE`.execute(
        trx
      );
    if (bookings.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    const requests = await sql<{
      status: string;
      requesterType: string;
      requesterId: string;
      description: string;
    }>`
      SELECT status,"requesterType","requesterId",description FROM "serviceVisitRequest"
      WHERE id=${input.requestId} AND "companyId"=${companyId} AND "customerId"=${visit.customerId}
        AND "requestType"='cancellation' AND "targetReservationId"=${reservationId} AND version=${input.expectedVersion}
        AND status IN ('submitted','under_review') FOR UPDATE`.execute(trx);
    const request = requests.rows[0];
    if (requests.rows.length !== 1 || !request)
      return { ok: false as const, reason: "conflict" as const };
    const rules = await sql<{
      enabled: boolean;
    }>`SELECT enabled FROM "approvalRule" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' FOR SHARE`.execute(trx);
    const waits = rules.rows.some((rule) => rule.enabled);
    let approvalId: string | null = null;
    if (waits) {
      const approval = await sql<{ id: string }>`INSERT INTO "approvalRequest"
        ("companyId","documentType","documentId","requestedBy","createdBy","requestNotes",status)
        VALUES (${companyId},'serviceVisit',${visitId},${userId},${userId},${input.reason || request.description},'Pending') RETURNING id`.execute(
        trx
      );
      approvalId = approval.rows[0].id;
    }
    const nextStatus = waits ? "accepted" : "converted";
    const moved = await sql<{
      version: number;
    }>`UPDATE "serviceVisitRequest" SET status=${nextStatus}::"serviceVisitRequestStatus",version=version+1,
      reason=${input.reason},"resultVisitId"=${visitId},"changeApprovalId"=${approvalId},
      "changeApprovalBookingVersion"=${waits ? input.expectedBookingVersion : null},"updatedBy"=${userId},"updatedAt"=now()
      WHERE id=${input.requestId} AND "companyId"=${companyId} RETURNING version`.execute(
      trx
    );
    if (!waits) {
      const cancelled =
        await sql`UPDATE "serviceVisit" SET status='Cancelled',reason=${input.reason || request.description},"updatedBy"=${userId}
      WHERE id=${visitId} AND "companyId"=${companyId} AND status='Scheduled' RETURNING id`.execute(
          trx
        );
      if (cancelled.rows.length !== 1)
        throw new Error("VISIT_CANCELLATION_CHANGED");
    }
    const result = {
      requestId: input.requestId,
      version: moved.rows[0].version
    };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${companyId},${input.requestId},'employee',${userId},'approve_cancellation',${input.idempotencyKey},${payload}::jsonb,${JSON.stringify(result)}::jsonb,${userId}) RETURNING id`.execute(
      trx
    );
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId","requestId","commandId","eventType","fromStatus","toStatus",version,"createdBy")
      VALUES (${companyId},${input.requestId},${command.rows[0].id},${waits ? "cancellation_approval_requested" : "cancellation_approved"},${request.status}::"serviceVisitRequestStatus",${nextStatus}::"serviceVisitRequestStatus",${result.version},${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
      VALUES (${companyId},${event.rows[0].id},${waits ? "internal" : request.requesterType},${waits ? "citas_approvers" : request.requesterId},${userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  });
}

/** Back-office triage; it remains internal until the endpoint's gate is proven. */
export async function decideCustomerVisitRequest(
  ctx: ServiceContext,
  raw: unknown,
  expectedRequestType?: string
) {
  const parsed = customerVisitRequestDecisionValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const payload = JSON.stringify(input);
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${userId} AND "companyId" = ${companyId} AND role = 'employee' FOR SHARE`.execute(
      trx
    );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([
      companyId,
      "employee",
      userId,
      "decide",
      input.idempotencyKey
    ])}, 0))`.execute(trx);
    const previous = await sql<{
      matches: boolean;
      result: { requestId: string; status: string; version: number };
    }>`
      SELECT payload = ${payload}::jsonb AS matches, result FROM "serviceVisitRequestCommand"
      WHERE "companyId" = ${companyId} AND "actorType" = 'employee' AND "actorId" = ${userId}
        AND operation = 'decide' AND "idempotencyKey" = ${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length) {
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    }
    // Take the order lock before changing an installation request. Recheck
    // the request after locking it in case its order changed while we waited.
    const snapshot = await sql<{
      salesOrderId: string | null;
      visitTypeId: string;
    }>`SELECT "salesOrderId", "visitTypeId"
      FROM "serviceVisitRequest" WHERE id = ${input.requestId} AND "companyId" = ${companyId}`.execute(
      trx
    );
    if (snapshot.rows.length !== 1)
      return { ok: false as const, reason: "notFound" as const };
    const typeId = snapshot.rows[0].visitTypeId;
    const type =
      await sql`SELECT id FROM "serviceVisitType" WHERE id = ${typeId} AND "companyId" = ${companyId} FOR SHARE`.execute(
        trx
      );
    if (type.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    const orderId = snapshot.rows[0].salesOrderId;
    if (orderId) {
      const order =
        await sql`SELECT id FROM "salesOrder" WHERE id = ${orderId} AND "companyId" = ${companyId} FOR UPDATE`.execute(
          trx
        );
      if (order.rows.length !== 1)
        return { ok: false as const, reason: "conflict" as const };
    }
    const locked = await sql<{
      status: string;
      version: number;
      salesOrderId: string | null;
      visitTypeId: string;
      requesterType: string;
      requesterId: string;
      requestType: string;
    }>`
      SELECT status, version, "salesOrderId", "visitTypeId", "requesterType", "requesterId", "requestType"
      FROM "serviceVisitRequest" WHERE id = ${input.requestId} AND "companyId" = ${companyId} FOR UPDATE`.execute(
      trx
    );
    const request = locked.rows[0];
    if (!request) return { ok: false as const, reason: "notFound" as const };
    if (
      request.visitTypeId !== typeId ||
      request.salesOrderId !== orderId ||
      (expectedRequestType !== undefined &&
        request.requestType !== expectedRequestType) ||
      request.version !== input.expectedVersion ||
      !["submitted", "under_review"].includes(request.status)
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const changed = await sql<{ version: number }>`UPDATE "serviceVisitRequest"
      SET status = ${input.to}::"serviceVisitRequestStatus", reason = ${input.reason},
        version = version + 1, "updatedBy" = ${userId}, "updatedAt" = now()
      WHERE id = ${input.requestId} AND "companyId" = ${companyId}
        AND status = ${request.status}::"serviceVisitRequestStatus" AND version = ${input.expectedVersion}
      RETURNING version`.execute(trx);
    if (changed.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    const result = {
      requestId: input.requestId,
      status: input.to,
      version: changed.rows[0].version
    };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
      VALUES (${companyId}, ${input.requestId}, 'employee', ${userId}, 'decide', ${input.idempotencyKey},
        ${payload}::jsonb, ${JSON.stringify(result)}::jsonb, ${userId}) RETURNING id`.execute(
      trx
    );
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId", "requestId", "commandId", "eventType", "fromStatus", "toStatus", version, "createdBy")
      VALUES (${companyId}, ${input.requestId}, ${command.rows[0].id}, ${input.to},
        ${request.status}::"serviceVisitRequestStatus", ${input.to}::"serviceVisitRequestStatus", ${result.version}, ${userId}) RETURNING id`.execute(
      trx
    );
    if (input.to !== "under_review") {
      await sql`INSERT INTO "serviceVisitRequestDelivery"
        ("companyId", "eventId", "recipientType", "recipientId", "createdBy")
        VALUES (${companyId}, ${event.rows[0].id}, ${request.requesterType}, ${request.requesterId}, ${userId})`.execute(
        trx
      );
    }
    return { ok: true as const, ...result };
  });
}

/**
 * Verify source records and reconcile one legacy customer identity. A caller
 * must supply a server-side legacy service client, never a URL or key from the
 * request. This building block is not exposed until its gate is proven.
 */
export async function reconcileLegacyVisitCustomer(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitIdentityReconciliationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const [user, client] = await Promise.all([
    legacy.auth.admin.getUserById(input.legacyUserId),
    legacy
      .from("clients")
      .select("id,empresa_id,auth_user_id,status")
      .eq("id", input.legacyClientId)
      .limit(2)
  ]);
  if (user.error || client.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (
    !user.data.user ||
    user.data.user.id !== input.legacyUserId ||
    client.data?.length !== 1 ||
    client.data[0].auth_user_id !== input.legacyUserId ||
    client.data[0].empresa_id !== input.legacyCompanyId ||
    client.data[0].status !== "active"
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const companyId = ctx.company.id;
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${ctx.auditUserId} AND "companyId" = ${companyId} AND role = 'employee' FOR SHARE`.execute(
      trx
    );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const membership = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${input.userId} AND "companyId" = ${companyId} AND role = 'customer' FOR SHARE`.execute(
      trx
    );
    if (membership.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const account = await sql`SELECT id FROM "customerAccount"
      WHERE id = ${input.userId} AND "companyId" = ${companyId} AND "customerId" = ${input.customerId} AND active FOR SHARE`.execute(
      trx
    );
    const customer = await sql`SELECT id FROM "customer"
      WHERE id = ${input.customerId} AND "companyId" = ${companyId} FOR SHARE`.execute(
      trx
    );
    if (account.rows.length !== 1 || customer.rows.length !== 1) {
      return { ok: false as const, reason: "forbidden" as const };
    }
    // Lock global legacy identifiers in a fixed order so concurrent operator
    // attempts cannot establish two incompatible mappings.
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`service-legacy-company:${input.legacyCompanyId}`}, 0))`.execute(
      trx
    );
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`service-legacy-client:${input.legacyClientId}`}, 0))`.execute(
      trx
    );
    const existingCustomer = await sql<{
      companyId: string;
      customerId: string;
    }>`SELECT "companyId", "customerId"
      FROM "serviceVisitLegacyCustomer" WHERE "legacyCompanyId" = ${input.legacyCompanyId}::uuid FOR UPDATE`.execute(
      trx
    );
    if (
      existingCustomer.rows.length &&
      (existingCustomer.rows[0].companyId !== companyId ||
        existingCustomer.rows[0].customerId !== input.customerId)
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const existingIdentity = await sql<{
      companyId: string;
      customerId: string;
      userId: string;
      legacyCompanyId: string;
      legacyUserId: string;
    }>`
      SELECT "companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId"
      FROM "serviceVisitLegacyIdentity" WHERE "legacyClientId" = ${input.legacyClientId}::uuid FOR UPDATE`.execute(
      trx
    );
    const prior = existingIdentity.rows[0];
    if (
      prior &&
      (prior.companyId !== companyId ||
        prior.customerId !== input.customerId ||
        prior.userId !== input.userId ||
        prior.legacyCompanyId !== input.legacyCompanyId ||
        prior.legacyUserId !== input.legacyUserId)
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    if (!existingCustomer.rows.length) {
      await sql`INSERT INTO "serviceVisitLegacyCustomer" ("companyId", "customerId", "legacyCompanyId", "createdBy")
        VALUES (${companyId}, ${input.customerId}, ${input.legacyCompanyId}::uuid, ${ctx.auditUserId})`.execute(
        trx
      );
    }
    if (!prior) {
      await sql`INSERT INTO "serviceVisitLegacyIdentity"
        ("companyId", "customerId", "userId", "legacyCompanyId", "legacyUserId", "legacyClientId", "createdBy")
        VALUES (${companyId}, ${input.customerId}, ${input.userId}, ${input.legacyCompanyId}::uuid,
          ${input.legacyUserId}::uuid, ${input.legacyClientId}::uuid, ${ctx.auditUserId})`.execute(
        trx
      );
    }
    return { ok: true as const };
  });
}

const legacyWorksiteObservationValidator = z.strictObject({
  legacyCompanyId: z.string().uuid(),
  externalId: z.string().uuid()
});

const legacyWorksiteSourceValidator = z.object({
  id: z.string().uuid(),
  empresa_id: z.string().uuid(),
  name: z.string().min(1),
  address: z.record(z.string(), z.unknown()),
  timezone: z.string().min(1),
  resolution_status: z.enum(["resolved", "unresolved_legacy", "archived"]),
  active: z.boolean(),
  updated_at: z.string().min(1)
});

/**
 * Refresh a separately reconciled site's source state. The mapping row is
 * locked before reading the source, so concurrent refreshes cannot commit in
 * reverse order. The source timestamp is descriptive: legacy has no trigger
 * guaranteeing it changes on every write. This is an observation, not a
 * certificate that the shared legacy worksite cannot change after the read.
 */
export async function observeLegacyVisitWorksite(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyWorksiteObservationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data;
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${ctx.auditUserId} AND "companyId" = ${ctx.company.id} AND role = 'employee' FOR SHARE`.execute(
      trx
    );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const mapping = await sql<{
      id: string;
    }>`SELECT l.id FROM "serviceVisitLegacyLocation" l
      JOIN "serviceVisitLegacyCustomer" c ON c."companyId" = l."companyId"
        AND c."customerId" = l."customerId" AND c."legacyCompanyId" = ${input.legacyCompanyId}::uuid
      JOIN "customerLocation" site ON site.id = l."customerLocationId"
        AND site."companyId" = l."companyId" AND site."customerId" = l."customerId"
      WHERE l."companyId" = ${ctx.company.id} AND l."externalId" = ${input.externalId}::uuid
      FOR UPDATE OF l`.execute(trx);
    if (mapping.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };

    let source;
    try {
      source = await legacy
        .from("obras")
        .select(
          "id,empresa_id,name,address,timezone,resolution_status,active,updated_at"
        )
        .eq("id", input.externalId)
        .eq("empresa_id", input.legacyCompanyId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000));
    } catch {
      return { ok: false as const, reason: "unavailable" as const };
    }
    if (source.error)
      return { ok: false as const, reason: "unavailable" as const };
    if (source.data?.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const observed = legacyWorksiteSourceValidator.safeParse(source.data[0]);
    if (
      !observed.success ||
      observed.data.id.toLowerCase() !== input.externalId.toLowerCase() ||
      observed.data.empresa_id.toLowerCase() !==
        input.legacyCompanyId.toLowerCase()
    )
      return { ok: false as const, reason: "unreconciled" as const };
    const snapshot = {
      name: observed.data.name,
      address: observed.data.address,
      timezone: observed.data.timezone,
      resolutionStatus: observed.data.resolution_status,
      active: observed.data.active,
      sourceUpdatedAt: observed.data.updated_at
    };
    const updated = await sql<{
      observedAt: string;
    }>`UPDATE "serviceVisitLegacyLocation"
      SET "sourceSnapshot" = ${JSON.stringify(snapshot)}::jsonb,
        "sourceObservedAt" = clock_timestamp(), "updatedBy" = ${ctx.auditUserId}, "updatedAt" = clock_timestamp()
      WHERE id = ${mapping.rows[0].id} AND "companyId" = ${ctx.company.id}
      RETURNING "sourceObservedAt"::text AS "observedAt"`.execute(trx);
    return { ok: true as const, observedAt: updated.rows[0].observedAt };
  });
}

const observedWorksiteValidator = z.object({
  name: z.string(),
  address: z.record(z.string(), z.unknown()),
  timezone: z.string().min(1),
  resolutionStatus: z.enum(["resolved", "unresolved_legacy", "archived"]),
  active: z.boolean()
});
const draftWorksiteValidator = z.object({
  name: z.string(),
  address: z.union([z.string(), z.record(z.string(), z.unknown())]),
  resolutionStatus: z
    .enum(["resolved", "unresolved_legacy", "archived"])
    .optional()
});
const projectedWindowValidator = z.object({
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  timezone: z.string().min(1),
  rank: z.number().int().min(1).max(3)
});

/** Match the legacy worksite-address projection without guessing an address. */
function legacyWorksiteAddress(address: unknown): string {
  if (typeof address === "string") return address;
  if (!address || typeof address !== "object" || Array.isArray(address))
    return "";
  const row = address as Record<string, unknown>;
  const structured = [row.street, row.city, row.state, row.postal_code]
    .filter(
      (value): value is string =>
        typeof value === "string" && Boolean(value.trim())
    )
    .join(", ");
  if (structured) return structured;
  const fallback = [
    row.formatted,
    row.label,
    row.raw_address,
    row.address,
    row.description,
    row.legacy_text
  ].find(
    (value): value is string =>
      typeof value === "string" &&
      Boolean(value.trim()) &&
      !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value.trim())
  );
  return fallback && !/por definir/i.test(fallback) ? fallback : "";
}

/**
 * Internal preparation only. Existing source coverage and observations must be
 * revalidated at cutover; an observed shared worksite may change afterwards.
 * A missing relation refuses the entire result, never a partial customer list.
 */
async function projectLegacyCustomerVisitRequests(
  trx: Transaction<KyselyDatabase>,
  actor: LegacyVisitCustomer
) {
  const rows = await sql<{
    internalId: string;
    externalId: string | null;
    requestKind: string;
    type: string | null;
    typeLabel: string;
    companyName: string;
    worksiteId: string | null;
    worksiteSnapshot: unknown;
    worksiteObservedAt: string | null;
    locationDraft: unknown;
    draftMatches: boolean;
    draftId: string | null;
    draftExternalId: string | null;
    draftOrigin: string | null;
    draftSnapshot: unknown;
    resolutionLocationId: string | null;
    resolvedLocationId: string | null;
    locationId: string | null;
    worksiteMappingId: string | null;
    orderId: string | null;
    hasOrder: boolean;
    quoteId: string | null;
    hasQuote: boolean;
    bookingId: string | null;
    bookingVersion: number | null;
    hasBooking: boolean;
    bookingVisitId: string | null;
    hasResultVisit: boolean;
    resultVisitId: string | null;
    description: string;
    status: string;
    version: number;
    reason: string | null;
    submittedAt: string;
    preferredWindows: unknown;
  }>`SELECT r.id AS "internalId", m."externalRequestId"::text AS "externalId", r."requestType" AS "requestKind",
      vt."externalCode" AS type, t.name AS "typeLabel", c.name AS "companyName",
      site.id AS "worksiteMappingId", site."externalId"::text AS "worksiteId", site."sourceSnapshot" AS "worksiteSnapshot",
      site."sourceObservedAt"::text AS "worksiteObservedAt", r."customerLocationId" AS "locationId",
      r."locationDraft", r."locationDraft" IS NOT DISTINCT FROM draft.snapshot AS "draftMatches",
      draft.id AS "draftId", draft."externalId"::text AS "draftExternalId",
      draft.origin AS "draftOrigin", draft.snapshot AS "draftSnapshot",
      resolution."customerLocationId" AS "resolutionLocationId", resolution."legacyLocationId" AS "resolvedLocationId",
      ord."externalId"::text AS "orderId", r."salesOrderId" IS NOT NULL AS "hasOrder",
      quote."externalId"::text AS "quoteId", r."quoteId" IS NOT NULL AS "hasQuote",
      booking."externalId"::text AS "bookingId", booking.version AS "bookingVersion",
      r."targetReservationId" IS NOT NULL AS "hasBooking", public.service_visit_legacy_appointment_id(r."companyId", bv.id)::text AS "bookingVisitId",
      r."resultVisitId" IS NOT NULL AS "hasResultVisit", public.service_visit_legacy_appointment_id(r."companyId", rv.id)::text AS "resultVisitId",
      r.description, r.status::text AS status, r.version, r.reason,
      to_char(coalesce(r."sourceSubmittedAt", r."createdAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "submittedAt",
      COALESCE(w.windows, '[]'::jsonb) AS "preferredWindows"
    FROM "serviceVisitRequest" r
    JOIN customer c ON c.id = r."customerId" AND c."companyId" = r."companyId"
    JOIN "serviceVisitType" t ON t.id = r."visitTypeId" AND t."companyId" = r."companyId"
    LEFT JOIN "serviceVisitLegacyType" vt ON vt."visitTypeId" = r."visitTypeId" AND vt."companyId" = r."companyId"
    LEFT JOIN "serviceVisitLegacyRequest" m ON m."requestId" = r.id AND m."companyId" = r."companyId"
    LEFT JOIN "serviceVisitLegacyRequestWorksite" rw ON rw."requestId" = r.id AND rw."companyId" = r."companyId" AND rw."customerId" = r."customerId"
    LEFT JOIN "serviceVisitLegacyDraftWorksite" draft ON draft.id = rw."draftWorksiteId" AND draft."companyId" = rw."companyId" AND draft."customerId" = rw."customerId"
    LEFT JOIN "serviceVisitLegacyWorksiteResolution" resolution ON resolution."draftWorksiteId" = draft.id AND resolution."companyId" = draft."companyId" AND resolution."customerId" = draft."customerId"
    LEFT JOIN "customerLocation" loc ON loc.id = r."customerLocationId" AND loc."companyId" = r."companyId" AND loc."customerId" = r."customerId"
    LEFT JOIN "serviceVisitLegacyLocation" site ON site."customerLocationId" = loc.id AND site."companyId" = r."companyId" AND site."customerId" = r."customerId"
    LEFT JOIN "salesOrder" o ON o.id = r."salesOrderId" AND o."companyId" = r."companyId" AND o."customerId" = r."customerId"
    LEFT JOIN "serviceVisitLegacyOrder" ord ON ord."salesOrderId" = o.id AND ord."companyId" = r."companyId" AND ord."customerId" = r."customerId"
    LEFT JOIN quote q ON q.id = r."quoteId" AND q."companyId" = r."companyId" AND q."customerId" = r."customerId"
    LEFT JOIN "serviceVisitLegacyQuote" quote ON quote."quoteId" = q.id AND quote."companyId" = r."companyId" AND quote."customerId" = r."customerId"
    LEFT JOIN "serviceVisitReservation" booking ON booking.id = r."targetReservationId" AND booking."companyId" = r."companyId" AND booking.integration = 'legacy-citas'
    LEFT JOIN "serviceVisit" bv ON bv.id = booking."serviceVisitId" AND bv."companyId" = booking."companyId" AND bv."customerId" = r."customerId"
    LEFT JOIN "serviceVisit" rv ON rv.id = r."resultVisitId" AND rv."companyId" = r."companyId" AND rv."customerId" = r."customerId"
    LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('startsAt', v."startsAt", 'endsAt', v."endsAt", 'timezone', v.timezone, 'rank', v.rank) ORDER BY v.rank) AS windows
      FROM "serviceVisitRequestWindow" v WHERE v."requestId" = r.id AND v."companyId" = r."companyId"
    ) w ON TRUE
    WHERE r."companyId" = ${actor.companyId} AND r."customerId" = ${actor.customerId}
      AND r."requesterType" = 'customer' AND r."requesterId" = ${actor.legacyClientId}
    ORDER BY coalesce(r."sourceSubmittedAt", r."createdAt") DESC, r.id DESC LIMIT 200`.execute(
    trx
  );

  const output = [];
  for (const row of rows.rows) {
    const windows = z
      .array(projectedWindowValidator)
      .max(3)
      .safeParse(row.preferredWindows);
    if (
      !row.externalId ||
      !row.type ||
      ![
        "toma_de_medidas",
        "instalacion",
        "servicio",
        "entrega",
        "recoleccion"
      ].includes(row.type) ||
      !["initial", "reschedule", "cancellation"].includes(row.requestKind) ||
      ![
        "submitted",
        "under_review",
        "accepted",
        "converted",
        "rejected",
        "withdrawn",
        "expired"
      ].includes(row.status) ||
      !windows.success ||
      new Set(windows.data.map((window) => window.rank)).size !==
        windows.data.length ||
      (row.hasOrder && !row.orderId) ||
      (row.hasQuote && !row.quoteId) ||
      (row.hasBooking &&
        (!row.bookingId ||
          row.bookingVersion === null ||
          !row.bookingVisitId)) ||
      (row.requestKind !== "initial" && !row.hasBooking) ||
      (row.hasResultVisit && !row.resultVisitId) ||
      (row.status === "converted" &&
        row.requestKind === "initial" &&
        !row.resultVisitId)
    )
      return { ok: false as const, reason: "unreconciled" as const };

    let worksiteId: string;
    let worksiteName: string;
    let worksiteResolution: string;
    let address: unknown;
    if (row.locationDraft !== null) {
      const draft = draftWorksiteValidator.safeParse(row.draftSnapshot);
      if (
        row.locationId ||
        !row.draftId ||
        !row.draftExternalId ||
        !row.draftMatches ||
        !draft.success ||
        (row.draftOrigin !== "carbon" && row.draftOrigin !== "legacy") ||
        (row.draftOrigin === "legacy" && !draft.data.resolutionStatus)
      )
        return { ok: false as const, reason: "unreconciled" as const };
      worksiteId = row.draftExternalId;
      worksiteName = draft.data.name;
      worksiteResolution =
        row.draftOrigin === "carbon"
          ? "unresolved_legacy"
          : draft.data.resolutionStatus!;
      address = draft.data.address;
    } else {
      const observed = observedWorksiteValidator.safeParse(
        row.worksiteSnapshot
      );
      if (
        !row.locationId ||
        !row.worksiteId ||
        !row.worksiteObservedAt ||
        !observed.success ||
        (row.draftId &&
          (row.resolutionLocationId !== row.locationId ||
            row.resolvedLocationId !== row.worksiteMappingId))
      )
        return { ok: false as const, reason: "unreconciled" as const };
      worksiteId = row.worksiteId;
      worksiteName = observed.data.name;
      worksiteResolution = observed.data.resolutionStatus;
      address = observed.data.address;
    }
    output.push({
      id: row.externalId,
      externalId: row.externalId,
      requestKind: row.requestKind,
      bookingId: row.bookingId,
      bookingVersion: row.bookingVersion,
      type: row.type,
      typeLabel: row.typeLabel,
      companyId: actor.legacyCompanyId,
      companyName: row.companyName,
      worksiteId,
      worksiteName,
      worksiteResolution,
      worksiteAddress: legacyWorksiteAddress(address),
      orderId: row.orderId,
      quoteId: row.quoteId,
      description: row.description,
      status: row.status,
      version: row.version,
      citaId: row.hasBooking ? row.bookingVisitId : row.resultVisitId,
      reason: row.reason,
      submittedAt: row.submittedAt,
      preferredWindows: windows.data,
      worksiteObservedAt:
        row.locationDraft === null ? row.worksiteObservedAt : null
    });
  }
  return {
    ok: true as const,
    requests: output,
    coverageProven: false as const
  };
}

/** Request summaries for one verified legacy customer, never another requester. */
export async function listLegacyCustomerVisitRequests(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  options?: { projection: "public-contract" }
) {
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor))) {
      return { ok: false as const, reason: "forbidden" as const };
    }
    if (options?.projection === "public-contract") {
      return projectLegacyCustomerVisitRequests(trx, actor);
    }
    const rows = await sql<{
      id: string;
      externalId: string | null;
      requestType: string;
      status: string;
      version: number;
      description: string;
      appointmentId: string | null;
      reservationId: string | null;
      submittedAt: string;
      preferredWindows: unknown;
    }>`SELECT r.id, m."externalRequestId"::text AS "externalId", r."requestType", r.status,
        r.version, r.description, public.service_visit_legacy_appointment_id(r."companyId", r."resultVisitId")::text AS "appointmentId",
        b."externalId"::text AS "reservationId", coalesce(r."sourceSubmittedAt", r."createdAt")::text AS "submittedAt",
        COALESCE(w.windows, '[]'::jsonb) AS "preferredWindows"
      FROM "serviceVisitRequest" r
      LEFT JOIN "serviceVisitLegacyRequest" m ON m."requestId" = r.id AND m."companyId" = r."companyId"
      LEFT JOIN "serviceVisitReservation" b ON b.id = r."targetReservationId" AND b."companyId" = r."companyId" AND b.integration = 'legacy-citas'
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('startsAt', v."startsAt", 'endsAt', v."endsAt",
          'timezone', v.timezone, 'rank', v.rank) ORDER BY v.rank) AS windows
        FROM "serviceVisitRequestWindow" v WHERE v."requestId" = r.id AND v."companyId" = r."companyId"
      ) w ON TRUE
      WHERE r."companyId" = ${actor.companyId} AND r."customerId" = ${actor.customerId}
        AND r."requesterType" = 'customer' AND r."requesterId" = ${actor.legacyClientId}
      ORDER BY coalesce(r."sourceSubmittedAt", r."createdAt") DESC, r.id DESC LIMIT 200`.execute(
      trx
    );
    // A missing identity is a reconciliation error, not an empty list and not
    // a fabricated UUID. The public adapter is not enabled by this read.
    if (
      rows.rows.some(
        (row) =>
          !row.externalId ||
          (row.requestType !== "initial" && !row.reservationId) ||
          (row.status === "converted" &&
            row.requestType !== "cancellation" &&
            !row.appointmentId)
      )
    ) {
      return { ok: false as const, reason: "unreconciled" as const };
    }
    return { ok: true as const, requests: rows.rows };
  });
}

/** Resolve exact instants to a configured Carbon slot; missing or ambiguous
 * configuration is a refusal. A writer first locks the configuration row,
 * validates ISO offsets and checks the hold against its transaction clock. */
export async function matchConfiguredVisitSlot(
  db: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    startsAt: string;
    endsAt: string;
    timezone: string;
  }
): Promise<{ visitDate: string; slot: VisitSlot } | null> {
  const found = await sql<{ visitDate: string; slot: VisitSlot }>`
    SELECT d.day::text AS "visitDate", s.slot AS slot
    FROM "serviceVisitSlotConfiguration" c
    JOIN pg_timezone_names tz ON tz.name = c.timezone
    CROSS JOIN LATERAL (SELECT (${args.startsAt}::timestamptz AT TIME ZONE c.timezone)::date AS day) d
    CROSS JOIN LATERAL (VALUES
      ('Morning', c."morningStart", c."morningEnd"),
      ('Afternoon', c."afternoonStart", c."afternoonEnd"),
      ('Day', c."dayStart", c."dayEnd")
    ) AS s(slot, starts, ends)
    WHERE c."companyId" = ${args.companyId} AND c.timezone = ${args.timezone}
      AND ${args.startsAt}::timestamptz < ${args.endsAt}::timestamptz
      AND (${args.startsAt}::timestamptz AT TIME ZONE c.timezone) = d.day + s.starts
      AND (${args.endsAt}::timestamptz AT TIME ZONE c.timezone) = d.day + s.ends
      AND ((d.day + s.starts) AT TIME ZONE c.timezone) = ${args.startsAt}::timestamptz
      AND ((d.day + s.ends) AT TIME ZONE c.timezone) = ${args.endsAt}::timestamptz`.execute(
    db
  );
  return found.rows.length === 1 ? found.rows[0] : null;
}

/** Lock the reconciled resources before creating or replacing a reservation. */
export async function lockVisitResources(
  trx: Transaction<KyselyDatabase>,
  companyId: string,
  input: { resourceIds: string[]; crewId: string | null }
): Promise<boolean> {
  const externalResources = JSON.stringify(input.resourceIds);
  const resources = await sql<{
    id: string;
    externalId: string;
    resourceType: string;
    crewId: string | null;
    employeeId: string | null;
    fixedAssetId: string | null;
  }>`
    SELECT id,"externalId"::text AS "externalId","resourceType","crewId","employeeId","fixedAssetId"
    FROM "serviceVisitResource" WHERE "companyId"=${companyId} AND active AND "verifiedAt" IS NOT NULL
      AND "externalId" IN (SELECT value::uuid FROM jsonb_array_elements_text(${externalResources}::jsonb))
    ORDER BY id FOR UPDATE`.execute(trx);
  if (
    resources.rows.length !== input.resourceIds.length ||
    resources.rows.some(
      (resource) =>
        (resource.resourceType === "person" && !resource.employeeId) ||
        (["crew", "contractor"].includes(resource.resourceType) &&
          !resource.crewId)
    )
  )
    return false;
  const employees = resources.rows.flatMap((resource) =>
    resource.employeeId ? [resource.employeeId] : []
  );
  if (employees.length) {
    const active =
      await sql`SELECT id FROM employee WHERE "companyId"=${companyId} AND active
      AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(employees)}::jsonb)) ORDER BY id FOR SHARE`.execute(
        trx
      );
    if (active.rows.length !== new Set(employees).size) return false;
  }
  const assets = resources.rows.flatMap((resource) =>
    resource.fixedAssetId ? [resource.fixedAssetId] : []
  );
  if (assets.length) {
    const active =
      await sql`SELECT id FROM "fixedAsset" WHERE "companyId"=${companyId} AND status IN ('Active','Fully Depreciated')
      AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(assets)}::jsonb)) ORDER BY id FOR SHARE`.execute(
        trx
      );
    if (active.rows.length !== new Set(assets).size) return false;
  }
  if (
    resources.rows.some((resource) => resource.employeeId || resource.crewId) &&
    !input.crewId
  )
    return false;
  if (input.crewId) {
    const crew =
      await sql`SELECT id FROM crew WHERE id=${input.crewId} AND "companyId"=${companyId} AND active FOR SHARE`.execute(
        trx
      );
    if (crew.rows.length !== 1) return false;
    // Membership writers take this company lock before committing. Resolve
    // the same nested crew closure used by field access and capacity checks.
    await sql`SELECT pg_advisory_xact_lock(hashtextextended('service-visit-capacity:' || ${companyId}, 0))`.execute(
      trx
    );
    const primary = resources.rows.find(
      (resource) => resource.externalId === input.resourceIds[0].toLowerCase()
    );
    const primaryHumanId =
      primary && (primary.employeeId || primary.crewId)
        ? primary.externalId
        : null;
    const linked = await sql<{ matched: boolean }>`SELECT EXISTS (
      SELECT 1 FROM "serviceVisitResource" r JOIN crew c ON c.id=${input.crewId} AND c."companyId"=r."companyId"
      WHERE r."companyId"=${companyId} AND r."externalId" IN (SELECT value::uuid FROM jsonb_array_elements_text(${externalResources}::jsonb))
        AND (${primaryHumanId}::uuid IS NULL OR r."externalId"=${primaryHumanId}::uuid)
        AND (r."crewId"=c.id OR r."employeeId" IN (SELECT public.service_visit_crew_member_ids(${companyId},c.id)))) AS matched`.execute(
      trx
    );
    if (!linked.rows[0]?.matched) return false;
  }
  return true;
}

/** Replace the requested booking while preserving Carbon's visit and approval chain. */
export async function rescheduleCustomerVisitRequest(
  ctx: ServiceContext,
  raw: unknown,
  office?: {
    transaction: Transaction<KyselyDatabase>;
    requireApproval: boolean;
  }
) {
  const parsed = rescheduleCustomerVisitRequestValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !ctx.can({ "service.visits": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data,
    companyId = ctx.company.id,
    userId = ctx.actor.userId;
  const payload = JSON.stringify(input),
    resourceIds = JSON.stringify(input.resourceIds);
  const execute = async (trx: Transaction<KyselyDatabase>) => {
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "userId"=${userId}
      AND "companyId"=${companyId} AND role='employee' FOR SHARE`.execute(trx);
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([companyId, "employee", userId, "reschedule", input.idempotencyKey])}, 0))`.execute(
      trx
    );
    const previous = await sql<{
      matches: boolean;
      result: {
        requestId: string;
        version: number;
        appointmentId: string;
        bookingId: string;
        waits: boolean;
      };
    }>`
      SELECT payload=${payload}::jsonb AS matches,result FROM "serviceVisitRequestCommand" WHERE "companyId"=${companyId}
        AND "actorType"='employee' AND "actorId"=${userId} AND operation='reschedule' AND "idempotencyKey"=${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length)
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    const candidate = await sql<{
      visitId: string;
      bookingId: string;
      visitTypeId: string;
    }>`
      SELECT b."serviceVisitId" AS "visitId",b.id AS "bookingId",r."visitTypeId"
      FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
      WHERE r.id=${input.requestId} AND r."companyId"=${companyId} AND r."requestType"='reschedule'`.execute(
      trx
    );
    if (candidate.rows.length !== 1 || !candidate.rows[0])
      return { ok: false as const, reason: "notFound" as const };
    const { visitId, bookingId: oldBookingId, visitTypeId } = candidate.rows[0];
    const types = await sql<{
      wholeDay: boolean;
    }>`SELECT "wholeDay" FROM "serviceVisitType"
      WHERE id=${visitTypeId} AND "companyId"=${companyId} AND active FOR SHARE`.execute(
      trx
    );
    if (types.rows.length !== 1 || !types.rows[0])
      return { ok: false as const, reason: "validation" as const };
    const pendingBefore =
      await sql`SELECT id FROM "approvalRequest" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' AND "documentId"=${visitId} AND status='Pending'`.execute(
        trx
      );
    if (pendingBefore.rows.length)
      return { ok: false as const, reason: "conflict" as const };
    const visits = await sql<{
      customerId: string;
      customerLocationId: string | null;
      customerContactId: string | null;
      salesOrderId: string | null;
      visitTypeId: string;
      billable: boolean;
      notes: string | null;
      destination: string | null;
      crewId: string | null;
      visitDate: string;
      slot: VisitSlot;
    }>`
      SELECT "customerId","customerLocationId","customerContactId","salesOrderId","visitTypeId",billable,notes,destination,"crewId","visitDate",slot
      FROM "serviceVisit" WHERE id=${visitId} AND "companyId"=${companyId} AND status='Scheduled' FOR UPDATE`.execute(
      trx
    );
    const original = visits.rows[0];
    if (
      visits.rows.length !== 1 ||
      !original ||
      original.visitTypeId !== visitTypeId
    )
      return { ok: false as const, reason: "conflict" as const };
    const pendingAfter =
      await sql`SELECT id FROM "approvalRequest" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' AND "documentId"=${visitId} AND status='Pending'`.execute(
        trx
      );
    if (pendingAfter.rows.length)
      return { ok: false as const, reason: "conflict" as const };
    if (original.salesOrderId) {
      const order =
        await sql`SELECT id FROM "salesOrder" WHERE id=${original.salesOrderId} AND "companyId"=${companyId} FOR UPDATE`.execute(
          trx
        );
      if (order.rows.length !== 1)
        return { ok: false as const, reason: "conflict" as const };
    }
    // Closing a Carbon visit synchronizes all of its reservations. Do not
    // silently cancel a second live legacy booking on the same appointment.
    const activeBookings = await sql<{
      id: string;
    }>`SELECT id FROM "serviceVisitReservation"
      WHERE "companyId"=${companyId} AND "serviceVisitId"=${visitId}
        AND status IN ('tentative','scheduled','dispatched','traveling','on_site') ORDER BY id FOR UPDATE`.execute(
      trx
    );
    if (
      activeBookings.rows.length !== 1 ||
      activeBookings.rows[0].id !== oldBookingId
    )
      return { ok: false as const, reason: "unreconciled" as const };
    const bookings = await sql<{
      externalId: string;
      integration: string;
    }>`SELECT "externalId"::text AS "externalId",integration
      FROM "serviceVisitReservation" WHERE id=${oldBookingId} AND "companyId"=${companyId} AND "serviceVisitId"=${visitId}
        AND integration='legacy-citas' AND status IN ('scheduled','dispatched') AND version=${input.expectedBookingVersion} FOR UPDATE`.execute(
      trx
    );
    const oldBooking = bookings.rows[0];
    if (bookings.rows.length !== 1 || !oldBooking)
      return { ok: false as const, reason: "conflict" as const };
    const requests = await sql<{
      status: string;
      customerId: string;
      customerLocationId: string | null;
      salesOrderId: string | null;
      quoteId: string | null;
      requesterType: string;
      requesterId: string;
      description: string;
    }>`
      SELECT status,"customerId","customerLocationId","salesOrderId","quoteId","requesterType","requesterId",description
      FROM "serviceVisitRequest" WHERE id=${input.requestId} AND "companyId"=${companyId} AND "requestType"='reschedule'
        AND "targetReservationId"=${oldBookingId} AND "resultVisitId" IS NULL AND "changeApprovalId" IS NULL
        AND version=${input.expectedVersion} AND status IN ('submitted','under_review') FOR UPDATE`.execute(
      trx
    );
    const request = requests.rows[0];
    if (
      requests.rows.length !== 1 ||
      !request ||
      request.customerId !== original.customerId ||
      request.customerLocationId !== original.customerLocationId ||
      request.salesOrderId !== original.salesOrderId ||
      input.orderId !== original.salesOrderId ||
      input.quoteId !== request.quoteId
    )
      return { ok: false as const, reason: "conflict" as const };
    const requestMapping = await sql`SELECT id FROM "serviceVisitLegacyRequest"
      WHERE "companyId"=${companyId} AND "requestId"=${input.requestId} FOR SHARE`.execute(
      trx
    );
    if (requestMapping.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const appointment = await sql<{
      externalId: string;
    }>`SELECT a."externalId"::text AS "externalId" FROM "serviceVisitLegacyAppointment" a
      WHERE a."companyId"=${companyId} AND a."externalId"=public.service_visit_legacy_appointment_id(${companyId},${visitId})
        AND a."quoteId" IS NOT DISTINCT FROM ${request.quoteId} FOR SHARE`.execute(
      trx
    );
    if (appointment.rows.length !== 1 || !appointment.rows[0])
      return { ok: false as const, reason: "unreconciled" as const };
    const configuration =
      await sql`SELECT "companyId" FROM "serviceVisitSlotConfiguration" WHERE "companyId"=${companyId} FOR SHARE`.execute(
        trx
      );
    if (configuration.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    const slot = await matchConfiguredVisitSlot(trx, {
      companyId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      timezone: input.timezone
    });
    const expiry = await sql<{
      valid: boolean;
    }>`SELECT ${input.holdExpiresAt}::timestamptz > clock_timestamp() AS valid`.execute(
      trx
    );
    if (
      !slot ||
      slot.visitDate !== input.requiredDate ||
      !isVisitDay(slot.visitDate) ||
      (types.rows[0].wholeDay && slot.slot !== "Day") ||
      !expiry.rows[0]?.valid ||
      !(await lockVisitResources(trx, companyId, input))
    )
      return { ok: false as const, reason: "validation" as const };
    const originalAssignments = await sql<{
      id: string;
      blocksCapacity: boolean;
    }>`SELECT a.id,a."blocksCapacity"
      FROM "serviceVisitReservationResource" a JOIN "serviceVisitReservation" b ON b.id=a."reservationId" AND b."companyId"=a."companyId"
      WHERE a."companyId"=${companyId} AND a."reservationId"=${oldBookingId}
        AND a."startsAt" < b."endsAt" AND a."endsAt" > b."startsAt" ORDER BY a.id FOR UPDATE OF a`.execute(
      trx
    );
    if (
      !originalAssignments.rows.some(
        (assignment) => assignment.blocksCapacity
      ) ||
      originalAssignments.rows.some((assignment) => !assignment.blocksCapacity)
    )
      return { ok: false as const, reason: "unreconciled" as const };
    const rules = await sql<{
      enabled: boolean;
    }>`SELECT enabled FROM "approvalRule" WHERE "companyId"=${companyId}
      AND "documentType"='serviceVisit' FOR SHARE`.execute(trx);
    const waits =
      office?.requireApproval === true ||
      rules.rows.some((rule) => rule.enabled);
    const deferredCrewId =
      original.crewId &&
      original.crewId === input.crewId &&
      original.visitDate === slot.visitDate &&
      original.slot === slot.slot
        ? original.crewId
        : null;
    const newVisit = await sql<{ id: string }>`INSERT INTO "serviceVisit"
      ("companyId","visitTypeId","customerId","customerLocationId","customerContactId","salesOrderId",
       "visitDate",slot,"crewId",billable,notes,destination,"rescheduledFromId","createdBy")
      VALUES (${companyId},${visitTypeId},${original.customerId},${original.customerLocationId},${original.customerContactId},${original.salesOrderId},
       ${slot.visitDate}::date,${slot.slot}::"serviceVisitSlot",${deferredCrewId ? null : input.crewId},${original.billable},${original.notes},${original.destination},${visitId},${userId}) RETURNING id`.execute(
      trx
    );
    const replacementVisitId = newVisit.rows[0].id,
      replacementBookingId = crypto.randomUUID();
    const replacement = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitReservation"
      ("companyId","serviceVisitId",integration,"externalId",status,"startsAt","endsAt",timezone,"holdExpiresAt","replacesExternalId","deferredCrewId","createdBy")
      VALUES (${companyId},${replacementVisitId},${oldBooking.integration},${replacementBookingId}::uuid,'tentative',
        ${input.startsAt}::timestamptz,${input.endsAt}::timestamptz,${input.timezone},${input.holdExpiresAt}::timestamptz,${oldBooking.externalId}::uuid,${deferredCrewId},${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId","reservationId","resourceId","externalAssignmentId","isPrimary","startsAt","endsAt","blocksCapacity","inheritedFromId","createdBy")
      SELECT ${companyId},${replacement.rows[0].id},r.id,gen_random_uuid(),x.ordinality=1,${input.startsAt}::timestamptz,${input.endsAt}::timestamptz,
        (source.id IS NULL),source.id,${userId}
      FROM jsonb_array_elements_text(${resourceIds}::jsonb) WITH ORDINALITY AS x(external_id,ordinality)
      JOIN "serviceVisitResource" r ON r."companyId"=${companyId} AND r."externalId"=x.external_id::uuid
      LEFT JOIN "serviceVisitReservationResource" source ON source."companyId"=${companyId} AND source."reservationId"=${oldBookingId}
        AND source."resourceId"=r.id AND source."blocksCapacity" AND source."startsAt"=${input.startsAt}::timestamptz
        AND source."endsAt"=${input.endsAt}::timestamptz ORDER BY x.ordinality`.execute(
      trx
    );
    let approvalId: string | null = null;
    if (waits) {
      const approval = await sql<{ id: string }>`INSERT INTO "approvalRequest"
        ("companyId","documentType","documentId","requestedBy","createdBy","requestNotes",status)
        VALUES (${companyId},'serviceVisit',${replacementVisitId},${userId},${userId},${request.description},'Pending') RETURNING id`.execute(
        trx
      );
      approvalId = approval.rows[0].id;
    }
    const nextStatus = waits ? "accepted" : "converted";
    const changed = await sql<{ version: number }>`UPDATE "serviceVisitRequest"
      SET status=${nextStatus}::"serviceVisitRequestStatus",version=version+1,"resultVisitId"=${replacementVisitId},
        "changeApprovalId"=${approvalId},"changeApprovalBookingVersion"=${waits ? input.expectedBookingVersion : null},"updatedBy"=${userId},"updatedAt"=now()
      WHERE id=${input.requestId} AND "companyId"=${companyId} AND version=${input.expectedVersion} RETURNING version`.execute(
      trx
    );
    if (changed.rows.length !== 1) throw new Error("VISIT_REQUEST_CHANGED");
    if (!waits) {
      const scheduled =
        await sql`UPDATE "serviceVisit" SET status='Scheduled',"updatedBy"=${userId}
        WHERE id=${replacementVisitId} AND "companyId"=${companyId} AND status='Pending' RETURNING id`.execute(
          trx
        );
      if (scheduled.rows.length !== 1)
        throw new Error("VISIT_RESCHEDULE_CHANGED");
    }
    const result = {
      requestId: input.requestId,
      version: changed.rows[0].version,
      appointmentId: appointment.rows[0].externalId,
      bookingId: replacementBookingId,
      waits
    };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${companyId},${input.requestId},'employee',${userId},'reschedule',${input.idempotencyKey},${payload}::jsonb,${JSON.stringify(result)}::jsonb,${userId}) RETURNING id`.execute(
      trx
    );
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId","requestId","commandId","eventType","fromStatus","toStatus",version,"createdBy")
      VALUES (${companyId},${input.requestId},${command.rows[0].id},${waits ? "reschedule_approval_requested" : "reschedule_approved"},
        ${request.status}::"serviceVisitRequestStatus",${nextStatus}::"serviceVisitRequestStatus",${result.version},${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
      VALUES (${companyId},${event.rows[0].id},${waits ? "internal" : request.requesterType},${waits ? "citas_approvers" : request.requesterId},${userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  };
  return withTransaction(office?.transaction ?? ctx.asSystem.pg, execute);
}

/** Convert an initial request using the configured Carbon slot and all of its
 * reconciled resources. This is internal until capacity, auth and delivery
 * races have passed on the live boundary. */
export async function acceptCustomerVisitRequest(
  ctx: ServiceContext,
  raw: unknown
) {
  const parsed = acceptCustomerVisitRequestValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const payload = JSON.stringify(input);
  const externalResources = JSON.stringify(input.resourceIds);
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${userId} AND "companyId" = ${companyId} AND role = 'employee' FOR SHARE`.execute(
      trx
    );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([
      companyId,
      "employee",
      userId,
      "accept",
      input.idempotencyKey
    ])}, 0))`.execute(trx);
    const previous = await sql<{
      matches: boolean;
      result: { id: string; bookingId: string; waits: boolean };
    }>`
      SELECT payload = ${payload}::jsonb AS matches, result FROM "serviceVisitRequestCommand"
      WHERE "companyId" = ${companyId} AND "actorType" = 'employee' AND "actorId" = ${userId}
        AND operation = 'accept' AND "idempotencyKey" = ${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length)
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    const snapshot = await sql<{
      visitTypeId: string;
      salesOrderId: string | null;
    }>`
      SELECT "visitTypeId", "salesOrderId" FROM "serviceVisitRequest"
      WHERE id = ${input.requestId} AND "companyId" = ${companyId}`.execute(
      trx
    );
    if (snapshot.rows.length !== 1)
      return { ok: false as const, reason: "notFound" as const };
    const typeId = snapshot.rows[0].visitTypeId;
    const type = await sql<{
      wholeDay: boolean;
    }>`SELECT "wholeDay" FROM "serviceVisitType" WHERE id = ${typeId}
      AND "companyId" = ${companyId} AND active FOR SHARE`.execute(trx);
    if (type.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    const orderIds = [
      ...new Set(
        [snapshot.rows[0].salesOrderId, input.orderId].filter(
          (id): id is string => !!id
        )
      )
    ].sort();
    if (orderIds.length) {
      const lockedOrders =
        await sql`SELECT id FROM "salesOrder" WHERE "companyId" = ${companyId}
        AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(orderIds)}::jsonb)) ORDER BY id FOR UPDATE`.execute(
          trx
        );
      if (lockedOrders.rows.length !== orderIds.length)
        return { ok: false as const, reason: "validation" as const };
    }
    const requests = await sql<{
      status: string;
      version: number;
      visitTypeId: string;
      salesOrderId: string | null;
      customerId: string;
      customerLocationId: string | null;
      customerContactId: string | null;
      quoteId: string | null;
      description: string;
      requesterType: string;
      requesterId: string;
      requestType: string;
    }>`SELECT status, version, "visitTypeId", "salesOrderId", "customerId", "customerLocationId", "customerContactId",
        "quoteId", description, "requesterType", "requesterId", "requestType"
      FROM "serviceVisitRequest" WHERE id = ${input.requestId} AND "companyId" = ${companyId} FOR UPDATE`.execute(
      trx
    );
    const request = requests.rows[0];
    if (!request) return { ok: false as const, reason: "notFound" as const };
    if (
      request.visitTypeId !== typeId ||
      request.salesOrderId !== snapshot.rows[0].salesOrderId ||
      request.version !== input.expectedVersion ||
      request.requestType !== "initial" ||
      !["submitted", "under_review", "accepted"].includes(request.status)
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const mapping = await sql`SELECT id FROM "serviceVisitLegacyRequest"
      WHERE "requestId" = ${input.requestId} AND "companyId" = ${companyId} FOR SHARE`.execute(
      trx
    );
    if (mapping.rows.length !== 1 || !request.customerLocationId)
      return { ok: false as const, reason: "validation" as const };
    const location =
      await sql`SELECT id FROM "customerLocation" WHERE id = ${request.customerLocationId}
      AND "companyId" = ${companyId} AND "customerId" = ${request.customerId} FOR SHARE`.execute(
        trx
      );
    if (location.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    if (request.customerContactId) {
      const contact =
        await sql`SELECT id FROM "customerContact" WHERE id = ${request.customerContactId}
        AND "companyId" = ${companyId} AND "customerId" = ${request.customerId} FOR SHARE`.execute(
          trx
        );
      if (contact.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
    }
    const orderId = input.orderId ?? request.salesOrderId;
    if (orderId) {
      const order = await sql`SELECT id FROM "salesOrder" WHERE id = ${orderId}
        AND "companyId" = ${companyId} AND "customerId" = ${request.customerId}`.execute(
        trx
      );
      if (order.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
    }
    const quoteId = input.quoteId ?? request.quoteId;
    if (quoteId) {
      const quote =
        await sql`SELECT id FROM quote WHERE id = ${quoteId} AND "companyId" = ${companyId}
        AND "customerId" = ${request.customerId} FOR SHARE`.execute(trx);
      if (quote.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
    }
    const configuration =
      await sql`SELECT "companyId" FROM "serviceVisitSlotConfiguration"
      WHERE "companyId" = ${companyId} FOR SHARE`.execute(trx);
    if (configuration.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    const slot = await matchConfiguredVisitSlot(trx, {
      companyId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      timezone: input.timezone
    });
    const expiry = await sql<{
      valid: boolean;
    }>`SELECT ${input.holdExpiresAt}::timestamptz > clock_timestamp() AS valid`.execute(
      trx
    );
    if (
      !slot ||
      !isVisitDay(slot.visitDate) ||
      (type.rows[0].wholeDay && slot.slot !== "Day") ||
      !expiry.rows[0]?.valid
    )
      return { ok: false as const, reason: "validation" as const };
    if (!(await lockVisitResources(trx, companyId, input)))
      return { ok: false as const, reason: "validation" as const };
    const rules =
      await sql`SELECT id FROM "approvalRule" WHERE "companyId" = ${companyId}
      AND "documentType" = 'serviceVisit' AND enabled FOR SHARE`.execute(trx);
    const waits = rules.rows.length > 0;
    // SAE observes this transition inside the transaction and may exclude only
    // this request's verified UUID. Any refusal rolls the transition back.
    const moved = await sql<{ version: number }>`UPDATE "serviceVisitRequest"
      SET status = 'converted', version = version + 1, "salesOrderId" = ${orderId}, "quoteId" = ${quoteId},
        "updatedBy" = ${userId}, "updatedAt" = now()
      WHERE id = ${input.requestId} AND "companyId" = ${companyId} AND version = ${input.expectedVersion}
        AND status = ${request.status}::"serviceVisitRequestStatus" RETURNING version`.execute(
      trx
    );
    if (moved.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    const visit = await insertVisitInTransaction(trx, {
      companyId,
      userId,
      waits,
      requestNotes: null,
      visit: {
        visitTypeId: typeId,
        customerId: request.customerId,
        customerLocationId: request.customerLocationId,
        customerContactId: request.customerContactId,
        visitDate: slot.visitDate,
        slot: slot.slot,
        crewId: input.crewId,
        salesOrderId: orderId,
        billable: false,
        notes: input.instructions ?? request.description,
        destination: input.destination ?? null
      }
    });
    const appointmentId = crypto.randomUUID();
    const bookingId = crypto.randomUUID();
    const linkedRequest =
      await sql`UPDATE "serviceVisitRequest" SET "resultVisitId" = ${visit.id}
      WHERE id = ${input.requestId} AND "companyId" = ${companyId} AND status = 'converted' AND version = ${moved.rows[0].version} RETURNING id`.execute(
        trx
      );
    if (linkedRequest.rows.length !== 1)
      throw new Error("VISIT_REQUEST_CHANGED: request link failed");
    await sql`INSERT INTO "serviceVisitLegacyAppointment" ("companyId", "serviceVisitId", "externalId", "quoteId", "legacySnapshot", "createdBy", provenance)
      VALUES (${companyId}, ${visit.id}, ${appointmentId}::uuid, ${quoteId},
        jsonb_build_object('requiredDate', ${input.requiredDate}::text, 'title', ${input.title}::text,
          'instructions', ${input.instructions}::text, 'destination', ${input.destination}::text), ${userId}, 'carbon-compatibility')`.execute(
      trx
    );
    const booking = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitReservation"
      ("companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "holdExpiresAt", "createdBy")
      VALUES (${companyId}, ${visit.id}, 'legacy-citas', ${bookingId}::uuid, ${waits ? "tentative" : "scheduled"},
        ${input.startsAt}::timestamptz, ${input.endsAt}::timestamptz, ${input.timezone}, ${input.holdExpiresAt}::timestamptz, ${userId}) RETURNING id`.execute(
      trx
    );
    const linkedBooking = await sql`UPDATE "serviceVisitRequest"
      SET "targetReservationId" = ${booking.rows[0].id}
      WHERE id = ${input.requestId} AND "companyId" = ${companyId}
        AND status = 'converted' AND version = ${moved.rows[0].version}
        AND "resultVisitId" = ${visit.id} AND "targetReservationId" IS NULL
      RETURNING id`.execute(trx);
    if (linkedBooking.rows.length !== 1)
      throw new Error("VISIT_REQUEST_CHANGED: reservation link failed");
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "externalAssignmentId", "isPrimary", "startsAt", "endsAt", "createdBy")
      SELECT ${companyId}, ${booking.rows[0].id}, r.id, gen_random_uuid(), x.ordinality = 1, ${input.startsAt}::timestamptz, ${input.endsAt}::timestamptz, ${userId}
      FROM jsonb_array_elements_text(${externalResources}::jsonb) WITH ORDINALITY AS x(external_id, ordinality)
      JOIN "serviceVisitResource" r ON r."companyId" = ${companyId} AND r."externalId" = x.external_id::uuid ORDER BY x.ordinality`.execute(
      trx
    );
    const result = { id: appointmentId, bookingId, waits };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
      VALUES (${companyId}, ${input.requestId}, 'employee', ${userId}, 'accept', ${input.idempotencyKey}, ${payload}::jsonb,
        ${JSON.stringify(result)}::jsonb, ${userId}) RETURNING id`.execute(trx);
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId", "requestId", "commandId", "eventType", "fromStatus", "toStatus", version, "createdBy")
      VALUES (${companyId}, ${input.requestId}, ${command.rows[0].id}, 'converted', ${request.status}::"serviceVisitRequestStatus",
        'converted', ${moved.rows[0].version}, ${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId", "eventId", "recipientType", "recipientId", "createdBy")
      VALUES (${companyId}, ${event.rows[0].id}, ${request.requesterType}, ${request.requesterId}, ${userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  });
}

/** Resolve a customer request's draft to an existing location of that customer. */
export async function resolveCustomerVisitRequestSite(
  ctx: ServiceContext,
  raw: unknown
) {
  const parsed = resolveCustomerVisitRequestSiteValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const companyId = ctx.company.id;
  const userId = ctx.auditUserId;
  const payload = JSON.stringify(input);
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "userId" = ${userId} AND "companyId" = ${companyId} AND role = 'employee' FOR SHARE`.execute(
      trx
    );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([
      companyId,
      "employee",
      userId,
      "resolve_site",
      input.idempotencyKey
    ])}, 0))`.execute(trx);
    const previous = await sql<{
      matches: boolean;
      result: { requestId: string; version: number };
    }>`
      SELECT payload = ${payload}::jsonb AS matches, result FROM "serviceVisitRequestCommand"
      WHERE "companyId" = ${companyId} AND "actorType" = 'employee' AND "actorId" = ${userId}
        AND operation = 'resolve_site' AND "idempotencyKey" = ${input.idempotencyKey}`.execute(
      trx
    );
    if (previous.rows.length)
      return previous.rows[0].matches
        ? { ok: true as const, ...previous.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    const snapshot = await sql<{
      visitTypeId: string;
      salesOrderId: string | null;
    }>`SELECT "visitTypeId", "salesOrderId"
      FROM "serviceVisitRequest" WHERE id = ${input.requestId} AND "companyId" = ${companyId}`.execute(
      trx
    );
    if (snapshot.rows.length !== 1)
      return { ok: false as const, reason: "notFound" as const };
    const { visitTypeId, salesOrderId } = snapshot.rows[0];
    const type =
      await sql`SELECT id FROM "serviceVisitType" WHERE id = ${visitTypeId} AND "companyId" = ${companyId} FOR SHARE`.execute(
        trx
      );
    if (type.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    if (salesOrderId) {
      const order =
        await sql`SELECT id FROM "salesOrder" WHERE id = ${salesOrderId} AND "companyId" = ${companyId} FOR UPDATE`.execute(
          trx
        );
      if (order.rows.length !== 1)
        return { ok: false as const, reason: "conflict" as const };
    }
    const locked = await sql<{
      status: string;
      version: number;
      requestType: string;
      visitTypeId: string;
      salesOrderId: string | null;
      customerId: string;
      locationDraft: unknown;
    }>`
      SELECT status, version, "requestType", "visitTypeId", "salesOrderId", "customerId", "locationDraft" FROM "serviceVisitRequest"
      WHERE id = ${input.requestId} AND "companyId" = ${companyId} FOR UPDATE`.execute(
      trx
    );
    const request = locked.rows[0];
    if (!request) return { ok: false as const, reason: "notFound" as const };
    if (
      request.visitTypeId !== visitTypeId ||
      request.salesOrderId !== salesOrderId ||
      request.requestType !== "initial" ||
      request.version !== input.expectedVersion ||
      !["submitted", "under_review"].includes(request.status)
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const site =
      await sql`SELECT id FROM "customerLocation" WHERE id = ${input.customerLocationId}
      AND "companyId" = ${companyId} AND "customerId" = ${request.customerId} FOR SHARE`.execute(
        trx
      );
    if (site.rows.length !== 1)
      return { ok: false as const, reason: "validation" as const };
    let resolution: { draftId: string; mappingId: string } | null = null;
    if (request.locationDraft !== null) {
      const draft = await sql<{ draftId: string }>`SELECT d.id AS "draftId"
        FROM "serviceVisitLegacyRequestWorksite" w
        JOIN "serviceVisitLegacyDraftWorksite" d ON d.id = w."draftWorksiteId"
          AND d."companyId" = w."companyId" AND d."customerId" = w."customerId"
        WHERE w."requestId" = ${input.requestId} AND w."companyId" = ${companyId}
          AND w."customerId" = ${request.customerId} FOR UPDATE OF d`.execute(
        trx
      );
      const mapping = await sql<{
        id: string;
      }>`SELECT id FROM "serviceVisitLegacyLocation"
        WHERE "customerLocationId" = ${input.customerLocationId} AND "companyId" = ${companyId}
          AND "customerId" = ${request.customerId} FOR SHARE`.execute(trx);
      if (draft.rows.length !== 1 || mapping.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
      const prior = await sql<{ locationId: string; mappingId: string }>`
        SELECT "customerLocationId" AS "locationId", "legacyLocationId" AS "mappingId"
        FROM "serviceVisitLegacyWorksiteResolution"
        WHERE "companyId" = ${companyId} AND "draftWorksiteId" = ${draft.rows[0].draftId}`.execute(
        trx
      );
      if (
        prior.rows[0] &&
        (prior.rows[0].locationId !== input.customerLocationId ||
          prior.rows[0].mappingId !== mapping.rows[0].id)
      )
        return { ok: false as const, reason: "conflict" as const };
      if (!prior.rows.length) {
        resolution = {
          draftId: draft.rows[0].draftId,
          mappingId: mapping.rows[0].id
        };
      }
    }
    const updated = await sql<{ version: number }>`UPDATE "serviceVisitRequest"
      SET "customerLocationId" = ${input.customerLocationId}, "locationDraft" = NULL, version = version + 1,
        "updatedBy" = ${userId}, "updatedAt" = now()
      WHERE id = ${input.requestId} AND "companyId" = ${companyId} AND version = ${input.expectedVersion}
        AND status = ${request.status}::"serviceVisitRequestStatus" RETURNING version`.execute(
      trx
    );
    if (updated.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    if (resolution) {
      await sql`INSERT INTO "serviceVisitLegacyWorksiteResolution"
        ("companyId", "customerId", "draftWorksiteId", "legacyLocationId", "customerLocationId", "createdBy")
        VALUES (${companyId}, ${request.customerId}, ${resolution.draftId}, ${resolution.mappingId},
          ${input.customerLocationId}, ${userId})`.execute(trx);
    }
    const result = {
      requestId: input.requestId,
      version: updated.rows[0].version
    };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId", "requestId", "actorType", "actorId", operation, "idempotencyKey", payload, result, "createdBy")
      VALUES (${companyId}, ${input.requestId}, 'employee', ${userId}, 'resolve_site', ${input.idempotencyKey},
        ${payload}::jsonb, ${JSON.stringify(result)}::jsonb, ${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestEvent" ("companyId", "requestId", "commandId", "eventType", "fromStatus", "toStatus", version, "createdBy")
      VALUES (${companyId}, ${input.requestId}, ${command.rows[0].id}, 'site_resolved', ${request.status}::"serviceVisitRequestStatus",
        ${request.status}::"serviceVisitRequestStatus", ${result.version}, ${userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  });
}

/** Reconcile one source reference after checking it in both systems. */
export async function reconcileLegacyVisitReference(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitReferenceReconciliationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const specs = {
    location: {
      source: "obras",
      sourceKey: "id",
      target: "customerLocation",
      mapping: "serviceVisitLegacyLocation",
      targetColumn: "customerLocationId",
      externalColumn: "externalId"
    },
    contact: {
      source: "clients",
      sourceKey: "id",
      target: "customerContact",
      mapping: "serviceVisitLegacyContact",
      targetColumn: "customerContactId",
      externalColumn: "externalId"
    },
    order: {
      source: "pedidos",
      sourceKey: "id",
      target: "salesOrder",
      mapping: "serviceVisitLegacyOrder",
      targetColumn: "salesOrderId",
      externalColumn: "externalId"
    },
    quote: {
      source: "quotation_drafts",
      sourceKey: "id",
      target: "quote",
      mapping: "serviceVisitLegacyQuote",
      targetColumn: "quoteId",
      externalColumn: "externalId"
    },
    visitType: {
      source: "cita_tipos",
      sourceKey: "code",
      target: "serviceVisitType",
      mapping: "serviceVisitLegacyType",
      targetColumn: "visitTypeId",
      externalColumn: "externalCode"
    }
  } as const;
  const spec = specs[input.referenceType];
  const externalId =
    input.referenceType === "visitType"
      ? input.externalId
      : input.externalId.toLowerCase();
  if (input.referenceType === "visitType") {
    const source = await legacy
      .from("cita_tipos")
      .select("code")
      .eq("code", externalId)
      .limit(2);
    if (source.error)
      return { ok: false as const, reason: "unavailable" as const };
    if (source.data?.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
  } else {
    const source = await legacy
      .from(spec.source)
      .select("id,empresa_id")
      .eq("id", externalId)
      .limit(2);
    if (source.error)
      return { ok: false as const, reason: "unavailable" as const };
    if (
      source.data?.length !== 1 ||
      source.data[0].empresa_id !== input.legacyCompanyId
    ) {
      return { ok: false as const, reason: "forbidden" as const };
    }
  }
  const expectedKind: Record<string, string> = {
    toma_de_medidas: "Measurement",
    instalacion: "Installation",
    servicio: "Service",
    entrega: "Delivery",
    recoleccion: "Pickup"
  };
  if (input.referenceType === "visitType" && !expectedKind[externalId]) {
    return { ok: false as const, reason: "validation" as const };
  }
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "userId" = ${ctx.auditUserId}
      AND "companyId" = ${ctx.company.id} AND role = 'employee' FOR SHARE`.execute(
        trx
      );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const legacyCustomer = await sql<{
      customerId: string;
    }>`SELECT "customerId" FROM "serviceVisitLegacyCustomer"
      WHERE "legacyCompanyId" = ${input.legacyCompanyId}::uuid AND "companyId" = ${ctx.company.id} FOR SHARE`.execute(
      trx
    );
    if (legacyCustomer.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const customerId = legacyCustomer.rows[0].customerId;
    const target =
      input.referenceType === "visitType"
        ? await sql`SELECT id FROM "serviceVisitType" WHERE id = ${input.targetId} AND "companyId" = ${ctx.company.id}
          AND kind::text = ${expectedKind[externalId]} FOR SHARE`.execute(trx)
        : await sql`SELECT id FROM ${sql.table(spec.target)} WHERE id = ${input.targetId} AND "companyId" = ${ctx.company.id}
          AND "customerId" = ${customerId} FOR SHARE`.execute(trx);
    if (target.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const locks = [
      JSON.stringify([
        "legacy-reference-external",
        ctx.company.id,
        input.referenceType,
        externalId
      ]),
      JSON.stringify([
        "legacy-reference-target",
        ctx.company.id,
        input.referenceType,
        input.targetId
      ])
    ].sort();
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(locks)}::jsonb) AS lock_key ORDER BY lock_key`.execute(
      trx
    );
    const customerProjection =
      input.referenceType === "visitType"
        ? sql`NULL::text`
        : sql.ref("customerId");
    const existing = await sql<{
      targetId: string;
      externalId: string;
      customerId: string | null;
    }>`
      SELECT ${sql.ref(spec.targetColumn)} AS "targetId", ${sql.ref(spec.externalColumn)}::text AS "externalId",
        ${customerProjection} AS "customerId" FROM ${sql.table(spec.mapping)}
      WHERE "companyId" = ${ctx.company.id} AND (${sql.ref(spec.externalColumn)}::text = ${externalId}
        OR ${sql.ref(spec.targetColumn)} = ${input.targetId}) FOR UPDATE`.execute(
      trx
    );
    if (existing.rows.length) {
      const found = existing.rows[0];
      return existing.rows.length === 1 &&
        found.targetId === input.targetId &&
        found.externalId === externalId &&
        (input.referenceType === "visitType" || found.customerId === customerId)
        ? { ok: true as const }
        : { ok: false as const, reason: "conflict" as const };
    }
    if (input.referenceType === "visitType") {
      await sql`INSERT INTO "serviceVisitLegacyType" ("companyId", "visitTypeId", "externalCode", "createdBy")
        VALUES (${ctx.company.id}, ${input.targetId}, ${externalId}, ${ctx.auditUserId})`.execute(
        trx
      );
    } else {
      await sql`INSERT INTO ${sql.table(spec.mapping)} ("companyId", "customerId", ${sql.ref(spec.targetColumn)}, "externalId", "createdBy")
        VALUES (${ctx.company.id}, ${customerId}, ${input.targetId}, ${externalId}::uuid, ${ctx.auditUserId})`.execute(
        trx
      );
    }
    return { ok: true as const };
  });
}

/** Bind a source resource to a specifically selected Carbon resource; names never establish identity. */
export async function reconcileLegacyVisitResource(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitResourceReconciliationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const source = await legacy
    .from("recursos_agendables")
    .select("id,empresa_id,kind,active")
    .eq("id", input.externalId)
    .limit(2);
  if (source.error)
    return { ok: false as const, reason: "unavailable" as const };
  const resource = source.data?.[0];
  if (
    source.data?.length !== 1 ||
    typeof resource.active !== "boolean" ||
    (resource.empresa_id !== null &&
      resource.empresa_id !== input.legacyCompanyId)
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const targets = {
    person: { table: "employee", column: "employeeId", active: true },
    crew: { table: "crew", column: "crewId", active: true },
    contractor: { table: "crew", column: "crewId", active: true },
    vehicle: { table: "fixedAsset", column: "fixedAssetId", active: false },
    equipment: { table: "fixedAsset", column: "fixedAssetId", active: false },
    facility: { table: "location", column: "locationId", active: false }
  } as const;
  const type = resource.kind as keyof typeof targets;
  const target = targets[type];
  if (!target) return { ok: false as const, reason: "validation" as const };
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const companyId = ctx.company.id;
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId" = ${companyId}
      AND "userId" = ${ctx.auditUserId} AND role = 'employee' FOR SHARE`.execute(
        trx
      );
    const customer =
      await sql`SELECT "customerId" FROM "serviceVisitLegacyCustomer"
      WHERE "companyId" = ${companyId} AND "legacyCompanyId" = ${input.legacyCompanyId}::uuid FOR SHARE`.execute(
        trx
      );
    if (employee.rows.length !== 1 || customer.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const carbon =
      await sql`SELECT id FROM ${sql.table(target.table)} WHERE "companyId" = ${companyId}
      AND id = ${input.targetId} ${target.active && resource.active ? sql`AND active` : sql``}
      ${target.table === "fixedAsset" && resource.active ? sql`AND status IN ('Active', 'Fully Depreciated')` : sql``} FOR SHARE`.execute(
        trx
      );
    if (carbon.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const locks = [
      JSON.stringify(["legacy-resource", companyId, input.externalId]),
      JSON.stringify([
        "carbon-resource",
        companyId,
        target.table,
        input.targetId
      ])
    ].sort();
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(locks)}::jsonb) AS lock_key ORDER BY lock_key`.execute(
      trx
    );
    const existing = await sql<{
      id: string;
      externalId: string;
      resourceType: string;
      targetId: string | null;
      verified: boolean;
      active: boolean;
    }>`
      SELECT id, "externalId"::text AS "externalId", "resourceType", ${sql.ref(target.column)} AS "targetId",
        "verifiedAt" IS NOT NULL AS verified, active FROM "serviceVisitResource"
      WHERE "companyId" = ${companyId} AND ("externalId" = ${input.externalId}::uuid OR ${sql.ref(target.column)} = ${input.targetId})
      FOR UPDATE`.execute(trx);
    if (existing.rows.length) {
      const row = existing.rows[0];
      if (
        existing.rows.length !== 1 ||
        row.externalId !== input.externalId ||
        row.resourceType !== type ||
        (row.targetId !== null && row.targetId !== input.targetId)
      )
        return { ok: false as const, reason: "conflict" as const };
      if (!row.verified || row.active !== resource.active) {
        const updated =
          await sql`UPDATE "serviceVisitResource" SET ${sql.ref(target.column)} = ${input.targetId},
          "verifiedAt" = now(), active = ${resource.active}, "updatedBy" = ${ctx.auditUserId}, "updatedAt" = now()
          WHERE id = ${row.id} AND "companyId" = ${companyId} AND active = ${row.active}
            AND "verifiedAt" IS ${row.verified ? sql`NOT NULL` : sql`NULL`} RETURNING id`.execute(
            trx
          );
        if (updated.rows.length !== 1)
          return { ok: false as const, reason: "conflict" as const };
      }
      return { ok: true as const };
    }
    await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", ${sql.ref(target.column)}, active, "verifiedAt", "createdBy")
      VALUES (${companyId}, ${input.externalId}::uuid, ${type}, ${input.targetId}, ${resource.active}, now(), ${ctx.auditUserId})`.execute(
      trx
    );
    return { ok: true as const };
  });
}

const legacyReservationProjection = `id,cita_id,status,slot,timezone,hold_expires_at,replaces_booking_id,version,created_at,
    successors:cita_reservas!cita_reservas_replaces_booking_id_fkey(id),
    successorCount:cita_reservas!cita_reservas_replaces_booking_id_fkey(count),
    assignmentCount:cita_asignaciones(count),
    citas!inner(id,empresa_id,obra_id,tipo_code,pedido_id,cotizacion_id,title,instructions,destination,required_date,location_snapshot,version),
    cita_asignaciones(id,resource_id,role,is_primary,slot,blocks_capacity,created_at,
      recursos_agendables!inner(id,empresa_id,kind,external_ref,display_name,active,metadata))`;

/** Reconcile a source reservation only where Carbon already has its exact visit.
 * Holds and replacement chains remain unresolved; this does not certify cutover. */
export async function reconcileLegacyVisitReservation(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitReservationReconciliationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const response = await legacy
    .from("cita_reservas")
    .select(legacyReservationProjection)
    .eq("id", input.reservationId)
    .limit(2);
  if (response.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (response.data?.length !== 1)
    return { ok: false as const, reason: "validation" as const };
  const snapshot = legacyReservationSnapshotValidator.safeParse(
    response.data[0]
  );
  if (!snapshot.success)
    return { ok: false as const, reason: "validation" as const };
  const source = snapshot.data;
  if (
    source.id !== input.reservationId ||
    source.cita_id !== source.citas.id ||
    source.citas.empresa_id !== input.legacyCompanyId ||
    source.version !== input.expectedVersion
  ) {
    return { ok: false as const, reason: "conflict" as const };
  }
  // Legacy tentative holds need their own expiry/approval reconciliation; chained
  // replacements need a proven Carbon chain. Neither can certify coverage here.
  if (
    source.status !== "scheduled" ||
    source.replaces_booking_id ||
    source.successors.length ||
    source.successorCount[0].count !== 0 ||
    source.assignmentCount[0].count !== source.cita_asignaciones.length ||
    !source.citas.obra_id ||
    !source.citas.tipo_code
  )
    return { ok: false as const, reason: "unreconciled" as const };
  const assignments = source.cita_asignaciones;
  if (
    new Set(assignments.map((x) => x.id)).size !== assignments.length ||
    assignments.some(
      (x) =>
        x.resource_id !== x.recursos_agendables.id ||
        (x.recursos_agendables.empresa_id !== null &&
          x.recursos_agendables.empresa_id !== input.legacyCompanyId)
    )
  ) {
    return { ok: false as const, reason: "validation" as const };
  }
  assignments.sort((a, b) => a.id.localeCompare(b.id));
  const serialized = JSON.stringify(source);
  const serializedAssignments = JSON.stringify(assignments);
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const companyId = ctx.company.id;
    const userId = ctx.auditUserId;
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId" = ${companyId}
      AND "userId" = ${userId} AND role = 'employee' FOR SHARE`.execute(trx);
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const locks = [
      JSON.stringify(["legacy-booking", companyId, source.id]),
      JSON.stringify(["legacy-appointment", companyId, source.cita_id]),
      JSON.stringify(["carbon-visit", companyId, input.visitId])
    ].sort();
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(locks)}::jsonb) AS lock_key ORDER BY lock_key`.execute(
      trx
    );
    const visit = await sql<{ matches: boolean; quoteId: string | null }>`
      SELECT (v.status = 'Scheduled' AND v."customerId" = c."customerId" AND v."visitTypeId" = t."visitTypeId"
        AND v."customerLocationId" = l."customerLocationId" AND v."salesOrderId" IS NOT DISTINCT FROM o."salesOrderId"
        AND (${source.citas.cotizacion_id}::uuid IS NULL OR q."quoteId" IS NOT NULL)
        AND v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningStart" WHEN 'Afternoon' THEN sc."afternoonStart" ELSE sc."dayStart" END
          = lower(${source.slot}::tstzrange) AT TIME ZONE sc.timezone
        AND v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningEnd" WHEN 'Afternoon' THEN sc."afternoonEnd" ELSE sc."dayEnd" END
          = upper(${source.slot}::tstzrange) AT TIME ZONE sc.timezone
        AND sc.timezone = ${source.timezone}
        AND ((lower(${source.slot}::tstzrange) AT TIME ZONE sc.timezone) AT TIME ZONE sc.timezone) = lower(${source.slot}::tstzrange)
        AND ((upper(${source.slot}::tstzrange) AT TIME ZONE sc.timezone) AT TIME ZONE sc.timezone) = upper(${source.slot}::tstzrange)) AS matches,
        q."quoteId"
      FROM "serviceVisit" v
      JOIN "serviceVisitLegacyCustomer" c ON c."companyId" = v."companyId" AND c."legacyCompanyId" = ${input.legacyCompanyId}::uuid
      JOIN "serviceVisitLegacyType" t ON t."companyId" = v."companyId" AND t."externalCode" = ${source.citas.tipo_code}
      JOIN "serviceVisitLegacyLocation" l ON l."companyId" = v."companyId" AND l."customerId" = c."customerId" AND l."externalId" = ${source.citas.obra_id}::uuid
      JOIN "serviceVisitSlotConfiguration" sc ON sc."companyId" = v."companyId"
      LEFT JOIN "serviceVisitLegacyOrder" o ON o."companyId" = v."companyId" AND o."customerId" = c."customerId" AND o."externalId" = ${source.citas.pedido_id}::uuid
      LEFT JOIN "serviceVisitLegacyQuote" q ON q."companyId" = v."companyId" AND q."customerId" = c."customerId" AND q."externalId" = ${source.citas.cotizacion_id}::uuid
      WHERE v.id = ${input.visitId} AND v."companyId" = ${companyId}
        AND (${source.citas.pedido_id}::uuid IS NULL OR o."salesOrderId" IS NOT NULL)
      FOR UPDATE OF v FOR SHARE OF c, t, l, sc`.execute(trx);
    if (visit.rows.length !== 1 || !visit.rows[0].matches)
      return { ok: false as const, reason: "unreconciled" as const };
    const appointment = await sql<{
      serviceVisitId: string;
      externalId: string;
      matches: boolean;
    }>`SELECT "serviceVisitId", "externalId"::text AS "externalId",
      "quoteId" IS NOT DISTINCT FROM ${visit.rows[0].quoteId} AND "legacySnapshot" = ${JSON.stringify(source.citas)}::jsonb AS matches
      FROM "serviceVisitLegacyAppointment" WHERE "companyId" = ${companyId}
      AND ("externalId" = ${source.cita_id}::uuid OR "serviceVisitId" = ${input.visitId}) FOR UPDATE`.execute(
      trx
    );
    if (
      appointment.rows.length > 1 ||
      (appointment.rows[0] &&
        (appointment.rows[0].serviceVisitId !== input.visitId ||
          appointment.rows[0].externalId !== source.cita_id ||
          !appointment.rows[0].matches))
    ) {
      return { ok: false as const, reason: "conflict" as const };
    }
    const existing = await sql<{ id: string; matches: boolean }>`SELECT b.id,
      b."serviceVisitId" = ${input.visitId} AND b."sourceSnapshot" = ${serialized}::jsonb
      AND b.status = ${source.status} AND b.version = ${source.version} AND b.timezone = ${source.timezone}
      AND b."startsAt" = lower(${source.slot}::tstzrange) AND b."endsAt" = upper(${source.slot}::tstzrange)
      AND b."holdExpiresAt" IS NOT DISTINCT FROM ${source.hold_expires_at}::timestamptz
      AND (SELECT count(*) FROM "serviceVisitReservationResource" a
        WHERE a."reservationId" = b.id AND a."companyId" = b."companyId") = jsonb_array_length(${serializedAssignments}::jsonb)
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_to_recordset(${serializedAssignments}::jsonb)
          AS x(id uuid, resource_id uuid, role text, is_primary boolean, slot text, blocks_capacity boolean)
        LEFT JOIN "serviceVisitReservationResource" a ON a."companyId" = b."companyId" AND a."reservationId" = b.id AND a."externalAssignmentId" = x.id
        LEFT JOIN "serviceVisitResource" r ON r.id = a."resourceId" AND r."companyId" = a."companyId"
        WHERE a.id IS NULL OR r."externalId" <> x.resource_id OR a."assignmentRole" <> x.role OR a."isPrimary" <> x.is_primary
          OR a."startsAt" <> lower(x.slot::tstzrange) OR a."endsAt" <> upper(x.slot::tstzrange) OR a."blocksCapacity" <> x.blocks_capacity
      ) AS matches
      FROM "serviceVisitReservation" b WHERE b."companyId" = ${companyId} AND b.integration = 'legacy-citas'
        AND b."externalId" = ${source.id}::uuid FOR UPDATE OF b`.execute(trx);
    if (existing.rows.length)
      return existing.rows[0].matches
        ? { ok: true as const, reservationId: existing.rows[0].id }
        : { ok: false as const, reason: "conflict" as const };
    // Serialize absent identities too, so a concurrent reconciler cannot bind
    // the same source UUID to a different Carbon resource after the check.
    const resourceLocks = [
      ...new Set(
        assignments.map((x) =>
          JSON.stringify(["legacy-resource", companyId, x.resource_id])
        )
      )
    ].sort();
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(resourceLocks)}::jsonb) AS lock_key ORDER BY lock_key`.execute(
      trx
    );
    await sql`SELECT r.id FROM "serviceVisitResource" r
      JOIN (SELECT DISTINCT resource_id FROM jsonb_to_recordset(${serializedAssignments}::jsonb) AS x(resource_id uuid)) x
        ON r."externalId" = x.resource_id WHERE r."companyId" = ${companyId} ORDER BY r.id FOR SHARE OF r`.execute(
      trx
    );
    const admissible = await sql<{ valid: boolean }>`SELECT NOT EXISTS (
      SELECT 1 FROM jsonb_to_recordset(${serializedAssignments}::jsonb)
        AS x(resource_id uuid, blocks_capacity boolean, recursos_agendables jsonb)
      LEFT JOIN "serviceVisitResource" r ON r."companyId" = ${companyId} AND r."externalId" = x.resource_id
      WHERE (r.id IS NOT NULL AND r."resourceType" <> x.recursos_agendables->>'kind')
        OR (x.blocks_capacity AND (r.id IS NULL OR NOT r.active OR r."verifiedAt" IS NULL
          OR (x.recursos_agendables->>'active')::boolean IS NOT TRUE))
    ) AS valid`.execute(trx);
    if (!admissible.rows[0]?.valid)
      return { ok: false as const, reason: "unreconciled" as const };
    await sql`INSERT INTO "serviceVisitResource" ("companyId", "externalId", "resourceType", active, "sourceSnapshot", "createdBy")
      SELECT DISTINCT ON (x.resource_id) ${companyId}, x.resource_id, x.recursos_agendables->>'kind', false, x.recursos_agendables, ${userId}
      FROM jsonb_to_recordset(${serializedAssignments}::jsonb) AS x(resource_id uuid, recursos_agendables jsonb)
      ORDER BY x.resource_id ON CONFLICT ("companyId", "externalId") DO NOTHING`.execute(
      trx
    );
    if (!appointment.rows.length)
      await sql`INSERT INTO "serviceVisitLegacyAppointment"
      ("companyId", "serviceVisitId", "externalId", "quoteId", "legacySnapshot", "createdBy", provenance)
      VALUES (${companyId}, ${input.visitId}, ${source.cita_id}::uuid, ${visit.rows[0].quoteId}, ${JSON.stringify(source.citas)}::jsonb, ${userId}, 'legacy-import')`.execute(
        trx
      );
    const booking = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitReservation"
      ("companyId", "serviceVisitId", integration, "externalId", status, "startsAt", "endsAt", timezone, "holdExpiresAt", version, "createdAt", "sourceSnapshot", "createdBy")
      VALUES (${companyId}, ${input.visitId}, 'legacy-citas', ${source.id}::uuid, ${source.status}, lower(${source.slot}::tstzrange),
        upper(${source.slot}::tstzrange), ${source.timezone}, ${source.hold_expires_at}::timestamptz, ${source.version}, ${source.created_at}::timestamptz, ${serialized}::jsonb, ${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitReservationResource" ("companyId", "reservationId", "resourceId", "externalAssignmentId", "assignmentRole", "isPrimary", "startsAt", "endsAt", "blocksCapacity", "createdAt", "createdBy")
      SELECT ${companyId}, ${booking.rows[0].id}, r.id, x.id, x.role, x.is_primary, lower(x.slot::tstzrange), upper(x.slot::tstzrange), x.blocks_capacity, x.created_at::timestamptz, ${userId}
      FROM jsonb_to_recordset(${serializedAssignments}::jsonb) AS x(id uuid, resource_id uuid, role text, is_primary boolean, slot text, blocks_capacity boolean, created_at text)
      JOIN "serviceVisitResource" r ON r."companyId" = ${companyId} AND r."externalId" = x.resource_id`.execute(
      trx
    );
    return { ok: true as const, reservationId: booking.rows[0].id };
  });
}

async function canObserveLegacyInventory(
  ctx: ServiceContext,
  legacyCompanyId: string
) {
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return false;
  const mapping =
    await sql`SELECT m."customerId" FROM "serviceVisitLegacyCustomer" m
    JOIN "userToCompany" utc ON utc."companyId" = m."companyId" AND utc."userId" = ${ctx.actor.userId} AND utc.role = 'employee'
    JOIN employee e ON e.id = utc."userId" AND e."companyId" = utc."companyId" AND e.active
    WHERE m."companyId" = ${ctx.company.id} AND m."legacyCompanyId" = ${legacyCompanyId}::uuid
      AND util.access_level(${ctx.actor.userId}, NULL, m."companyId", 'settings.integrations') >= 'Edit'::"permissionLevel"`.execute(
      ctx.asSystem.pg
    );
  return mapping.rows.length === 1;
}

/** Diagnostic source inventory. The source is not fenced and no import is implied. */
export async function observeLegacyAppointmentInventory(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitCoverageValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (!(await canObserveLegacyInventory(ctx, parsed.data.legacyCompanyId)))
    return { ok: false as const, reason: "forbidden" as const };
  const observed = await observeLegacyAppointments(
    legacy,
    parsed.data.legacyCompanyId
  );
  if (!observed.ok) return observed;
  const identities = await sql<{
    externalId: string;
  }>`SELECT a."externalId"::text AS "externalId"
    FROM "serviceVisitLegacyAppointment" a
    JOIN "serviceVisit" v ON v.id = a."serviceVisitId" AND v."companyId" = a."companyId"
    JOIN "serviceVisitLegacyCustomer" customer ON customer."companyId" = v."companyId" AND customer."customerId" = v."customerId"
      AND customer."legacyCompanyId" = ${parsed.data.legacyCompanyId}::uuid
    JOIN jsonb_array_elements_text(${JSON.stringify(observed.appointments.map((item) => item.id))}::jsonb) source(id)
      ON a."externalId" = source.id::uuid
    WHERE a."companyId" = ${ctx.company.id}`.execute(ctx.asSystem.pg);
  const mapped = new Set(
    identities.rows.map((row) => row.externalId.toLowerCase())
  );
  const sourceBookings = observed.appointments.flatMap((item) =>
    item.bookings.map((booking) => ({
      appointmentId: item.id,
      bookingId: booking.id
    }))
  );
  const reservationIdentities = await sql<{
    bookingId: string;
    reservationId: string;
  }>`
    SELECT source."bookingId"::text AS "bookingId", booking.id AS "reservationId"
    FROM jsonb_to_recordset(${JSON.stringify(sourceBookings)}::jsonb) AS source("appointmentId" uuid, "bookingId" uuid)
    JOIN "serviceVisitLegacyAppointment" a ON a."companyId" = ${ctx.company.id} AND a."externalId" = source."appointmentId"
    JOIN "serviceVisit" v ON v.id = a."serviceVisitId" AND v."companyId" = a."companyId"
    JOIN "serviceVisitLegacyCustomer" customer ON customer."companyId" = v."companyId" AND customer."customerId" = v."customerId"
      AND customer."legacyCompanyId" = ${parsed.data.legacyCompanyId}::uuid
    JOIN "serviceVisitReservation" booking ON booking."companyId" = a."companyId" AND booking."serviceVisitId" = v.id
      AND booking.integration = 'legacy-citas' AND booking."externalId" = source."bookingId"`.execute(
    ctx.asSystem.pg
  );
  const reservationIds = new Map(
    reservationIdentities.rows.map((row) => [
      row.bookingId.toLowerCase(),
      row.reservationId
    ])
  );
  const sourceAssignments = observed.appointments.flatMap((item) =>
    item.bookings.flatMap((booking) => {
      const reservationId = reservationIds.get(booking.id.toLowerCase());
      return reservationId
        ? booking.assignments.map((assignment) => ({
            reservationId,
            assignmentId: assignment.id,
            resourceId: assignment.resource_id
          }))
        : [];
    })
  );
  const assignmentIdentities = await sql<{
    reservationId: string;
    assignmentId: string;
  }>`
    SELECT source."reservationId", source."assignmentId"::text AS "assignmentId"
    FROM jsonb_to_recordset(${JSON.stringify(sourceAssignments)}::jsonb)
      AS source("reservationId" text, "assignmentId" uuid, "resourceId" uuid)
    JOIN "serviceVisitReservationResource" a ON a."companyId" = ${ctx.company.id}
      AND a."reservationId" = source."reservationId" AND a."externalAssignmentId" = source."assignmentId"
    JOIN "serviceVisitResource" resource ON resource."companyId" = a."companyId" AND resource.id = a."resourceId"
      AND resource."externalId" = source."resourceId"`.execute(ctx.asSystem.pg);
  const assignmentKeys = new Set(
    assignmentIdentities.rows.map(
      (row) => `${row.reservationId}:${row.assignmentId.toLowerCase()}`
    )
  );
  return {
    ...observed,
    appointments: observed.appointments.map((item) => ({
      ...item,
      hasCarbonIdentity: mapped.has(item.id.toLowerCase()),
      bookings: item.bookings.map((booking) => {
        const reservationId = reservationIds.get(booking.id.toLowerCase());
        return {
          ...booking,
          hasCarbonIdentity: reservationId !== undefined,
          assignments: booking.assignments.map((assignment) => ({
            ...assignment,
            hasCarbonIdentity:
              reservationId !== undefined &&
              assignmentKeys.has(
                `${reservationId}:${assignment.id.toLowerCase()}`
              )
          }))
        };
      })
    }))
  };
}

/** Request UUID links are observations, never proof that the history matches. */
export async function observeLegacyRequestInventory(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitCoverageValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (!(await canObserveLegacyInventory(ctx, parsed.data.legacyCompanyId)))
    return { ok: false as const, reason: "forbidden" as const };
  const observed = await observeLegacyRequests(
    legacy,
    parsed.data.legacyCompanyId
  );
  if (!observed.ok) return observed;
  const identities = await sql<{ externalId: string }>`
    SELECT m."externalRequestId"::text AS "externalId"
    FROM "serviceVisitLegacyRequest" m
    JOIN "serviceVisitRequest" r ON r.id = m."requestId" AND r."companyId" = m."companyId"
    JOIN "serviceVisitLegacyCustomer" c ON c."companyId" = r."companyId" AND c."customerId" = r."customerId"
      AND c."legacyCompanyId" = ${parsed.data.legacyCompanyId}::uuid
    JOIN jsonb_array_elements_text(${JSON.stringify(observed.requests.map((item) => item.id))}::jsonb) source(id)
      ON m."externalRequestId" = source.id::uuid
    WHERE m."companyId" = ${ctx.company.id}`.execute(ctx.asSystem.pg);
  const mapped = new Set(
    identities.rows.map((row) => row.externalId.toLowerCase())
  );
  return {
    ...observed,
    requests: observed.requests.map((item) => ({
      ...item,
      hasCarbonIdentity: mapped.has(item.id.toLowerCase())
    }))
  };
}

/** Compare a bounded, counted source inventory with Carbon. This is an
 * observation, not a cutover certificate: resource writers are not fenced. */
export async function observeLegacyVisitCoverage(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = legacyVisitCoverageValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const mapping =
    await sql`SELECT "customerId" FROM "serviceVisitLegacyCustomer"
    WHERE "companyId" = ${ctx.company.id} AND "legacyCompanyId" = ${parsed.data.legacyCompanyId}::uuid`.execute(
      ctx.asSystem.pg
    );
  if (mapping.rows.length !== 1)
    return { ok: false as const, reason: "forbidden" as const };
  const pageSize = 500;
  const maximum = 10000;
  let expected: number | null = null;
  const snapshots: Array<{ externalId: string; snapshot: unknown }> = [];
  const ids = new Set<string>();
  for (let offset = 0; offset < maximum; offset += pageSize) {
    const page = await legacy
      .from("cita_reservas")
      .select(legacyReservationProjection, { count: "exact" })
      .eq("citas.empresa_id", parsed.data.legacyCompanyId)
      .in("status", [
        "tentative",
        "scheduled",
        "dispatched",
        "traveling",
        "on_site"
      ])
      .order("id", { ascending: true })
      .range(offset, offset + pageSize - 1);
    if (page.error || page.count === null || !page.data)
      return { ok: false as const, reason: "unavailable" as const };
    if (expected === null) expected = page.count;
    if (
      page.count !== expected ||
      expected > maximum ||
      page.data.length !== Math.min(pageSize, expected - offset)
    ) {
      return { ok: false as const, reason: "incomplete" as const };
    }
    for (const value of page.data) {
      const parsedSnapshot =
        legacyReservationSnapshotValidator.safeParse(value);
      if (!parsedSnapshot.success)
        return { ok: false as const, reason: "incomplete" as const };
      const source = parsedSnapshot.data;
      if (
        source.citas.empresa_id !== parsed.data.legacyCompanyId ||
        source.cita_id !== source.citas.id ||
        source.assignmentCount[0].count !== source.cita_asignaciones.length ||
        source.successorCount[0].count !== source.successors.length ||
        ids.has(source.id) ||
        new Set(source.cita_asignaciones.map((item) => item.id)).size !==
          source.cita_asignaciones.length
      ) {
        return { ok: false as const, reason: "incomplete" as const };
      }
      source.cita_asignaciones.sort((a, b) => a.id.localeCompare(b.id));
      ids.add(source.id);
      snapshots.push({ externalId: source.id, snapshot: source });
    }
    if (snapshots.length === expected) break;
  }
  if (expected === null || snapshots.length !== expected)
    return { ok: false as const, reason: "incomplete" as const };
  const compared = await sql<{ externalId: string; reason: string | null }>`
    WITH source AS (SELECT * FROM jsonb_to_recordset(${JSON.stringify(snapshots)}::jsonb) AS x("externalId" uuid, snapshot jsonb))
    SELECT source."externalId"::text AS "externalId", CASE WHEN b.id IS NULL THEN 'missing'
      WHEN b."sourceSnapshot" IS DISTINCT FROM source.snapshot OR b.status IS DISTINCT FROM source.snapshot->>'status'
        OR b.status <> 'scheduled' OR v.id IS NULL OR v.status <> 'Scheduled'
        OR v."customerId" IS DISTINCT FROM customer."customerId" OR v."visitTypeId" IS DISTINCT FROM type."visitTypeId"
        OR v."customerLocationId" IS DISTINCT FROM site."customerLocationId"
        OR v."salesOrderId" IS DISTINCT FROM ord."salesOrderId"
        OR ((source.snapshot->'citas'->>'pedido_id') IS NOT NULL AND ord."salesOrderId" IS NULL)
        OR ((source.snapshot->'citas'->>'cotizacion_id') IS NOT NULL AND quote."quoteId" IS NULL)
        OR appt."serviceVisitId" IS DISTINCT FROM v.id OR appt."quoteId" IS DISTINCT FROM quote."quoteId"
        OR appt."legacySnapshot" IS DISTINCT FROM source.snapshot->'citas'
        OR sc.timezone IS DISTINCT FROM source.snapshot->>'timezone'
        OR v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningStart" WHEN 'Afternoon' THEN sc."afternoonStart" ELSE sc."dayStart" END
          IS DISTINCT FROM lower((source.snapshot->>'slot')::tstzrange) AT TIME ZONE sc.timezone
        OR v."visitDate" + CASE v.slot WHEN 'Morning' THEN sc."morningEnd" WHEN 'Afternoon' THEN sc."afternoonEnd" ELSE sc."dayEnd" END
          IS DISTINCT FROM upper((source.snapshot->>'slot')::tstzrange) AT TIME ZONE sc.timezone
        OR b.version IS DISTINCT FROM (source.snapshot->>'version')::integer
        OR b.timezone IS DISTINCT FROM source.snapshot->>'timezone'
        OR b."startsAt" IS DISTINCT FROM lower((source.snapshot->>'slot')::tstzrange)
        OR b."endsAt" IS DISTINCT FROM upper((source.snapshot->>'slot')::tstzrange)
        OR b."holdExpiresAt" IS DISTINCT FROM (source.snapshot->>'hold_expires_at')::timestamptz
        OR (SELECT count(*) FROM "serviceVisitReservationResource" a WHERE a."companyId" = b."companyId" AND a."reservationId" = b.id)
          <> jsonb_array_length(source.snapshot->'cita_asignaciones')
        OR EXISTS (SELECT 1 FROM jsonb_to_recordset(source.snapshot->'cita_asignaciones')
            AS x(id uuid, resource_id uuid, role text, is_primary boolean, slot text, blocks_capacity boolean)
          LEFT JOIN "serviceVisitReservationResource" a ON a."companyId" = b."companyId" AND a."reservationId" = b.id AND a."externalAssignmentId" = x.id
          LEFT JOIN "serviceVisitResource" r ON r."companyId" = a."companyId" AND r.id = a."resourceId"
          WHERE a.id IS NULL OR r."externalId" <> x.resource_id OR a."assignmentRole" <> x.role OR a."isPrimary" <> x.is_primary
            OR a."startsAt" <> lower(x.slot::tstzrange) OR a."endsAt" <> upper(x.slot::tstzrange) OR a."blocksCapacity" <> x.blocks_capacity
            OR (x.blocks_capacity AND (NOT r.active OR r."verifiedAt" IS NULL))) THEN 'changed'
      ELSE NULL END AS reason
    FROM source LEFT JOIN "serviceVisitReservation" b ON b."companyId" = ${ctx.company.id}
      AND b.integration = 'legacy-citas' AND b."externalId" = source."externalId"
    LEFT JOIN "serviceVisit" v ON v."companyId" = b."companyId" AND v.id = b."serviceVisitId"
    LEFT JOIN "serviceVisitLegacyCustomer" customer ON customer."companyId" = b."companyId" AND customer."legacyCompanyId" = ${parsed.data.legacyCompanyId}::uuid
    LEFT JOIN "serviceVisitLegacyType" type ON type."companyId" = b."companyId" AND type."externalCode" = source.snapshot->'citas'->>'tipo_code'
    LEFT JOIN "serviceVisitLegacyLocation" site ON site."companyId" = b."companyId" AND site."customerId" = customer."customerId"
      AND site."externalId" = (source.snapshot->'citas'->>'obra_id')::uuid
    LEFT JOIN "serviceVisitLegacyOrder" ord ON ord."companyId" = b."companyId" AND ord."customerId" = customer."customerId"
      AND ord."externalId" = (source.snapshot->'citas'->>'pedido_id')::uuid
    LEFT JOIN "serviceVisitLegacyQuote" quote ON quote."companyId" = b."companyId" AND quote."customerId" = customer."customerId"
      AND quote."externalId" = (source.snapshot->'citas'->>'cotizacion_id')::uuid
    LEFT JOIN "serviceVisitLegacyAppointment" appt ON appt."companyId" = b."companyId" AND appt."externalId" = (source.snapshot->>'cita_id')::uuid
    LEFT JOIN "serviceVisitSlotConfiguration" sc ON sc."companyId" = b."companyId"
    UNION ALL
    SELECT b."externalId"::text AS "externalId", 'extra' AS reason FROM "serviceVisitReservation" b
      WHERE b."companyId" = ${ctx.company.id} AND b.integration = 'legacy-citas'
        AND b.status IN ('tentative', 'scheduled', 'dispatched', 'traveling', 'on_site')
        AND b."sourceSnapshot"->'citas'->>'empresa_id' = ${parsed.data.legacyCompanyId}
        AND NOT EXISTS (SELECT 1 FROM source WHERE source."externalId" = b."externalId")
    ORDER BY "externalId"`.execute(ctx.asSystem.pg);
  const differences = compared.rows.filter((row) => row.reason !== null);
  return {
    ok: true as const,
    examined: expected,
    differences,
    observedComplete: differences.length === 0,
    coverageProven: false as const,
    reason: "resource_writers_not_fenced" as const
  };
}

/**
 * Internal review only. Do not expose as a route until authorization races
 * and the operator's recovery action have been verified.
 */
export async function listServiceVisitDeliveryReview(
  ctx: ServiceContext,
  raw: unknown = {}
) {
  const parsed = z
    .strictObject({
      limit: z.number().int().min(1).max(100).default(100),
      cursor: z
        .strictObject({
          createdAt: z.iso.datetime({ offset: true }),
          id: z.string().min(1)
        })
        .nullable()
        .default(null)
    })
    .safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  const input = parsed.data;
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "View" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const userId = ctx.actor.userId;
  const companyId = ctx.company.id;
  const result = await sql<{
    allowed: boolean;
    rows: Array<{
      id: string;
      requestId: string;
      eventType: string;
      recipientType: string;
      channel: string;
      status: string;
      version: number;
      reviewReason: string;
      createdAt: string;
      attemptedAt: string | null;
      completedAt: string | null;
    }>;
  }>`
    WITH permitted AS (
      SELECT EXISTS (
        SELECT 1 FROM "userToCompany" utc
        JOIN employee e ON e.id = utc."userId" AND e."companyId" = utc."companyId" AND e.active
        WHERE utc."userId" = ${userId} AND utc."companyId" = ${companyId} AND utc.role = 'employee'
          AND util.access_level(${userId}, NULL, ${companyId}, 'service.visits') >= 'View'::"permissionLevel"
      ) AS allowed
    )
    SELECT permitted.allowed, COALESCE((
      SELECT jsonb_agg(to_jsonb(r) ORDER BY r."createdAt" DESC, r.id DESC)
      FROM (
        SELECT a.id, e."requestId", e."eventType", d."recipientType", a.channel, a.status, a.version,
          a."reviewReason", to_char(a."createdAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
          a."attemptedAt"::text AS "attemptedAt", a."completedAt"::text AS "completedAt"
        FROM "serviceVisitRequestDeliveryAttempt" a
        JOIN "serviceVisitRequestDelivery" d ON d.id = a."deliveryId" AND d."companyId" = a."companyId"
        JOIN "serviceVisitRequestEvent" e ON e.id = d."eventId" AND e."companyId" = d."companyId"
        WHERE permitted.allowed AND a."companyId" = ${companyId}
          AND a.status IN ('blocked', 'attempting', 'not_sent', 'uncertain')
          AND (${input.cursor?.createdAt ?? null}::timestamptz IS NULL OR (a."createdAt", a.id) <
            (${input.cursor?.createdAt ?? null}::timestamptz, ${input.cursor?.id ?? null}))
        ORDER BY a."createdAt" DESC, a.id DESC LIMIT ${input.limit + 1}
      ) r
    ), '[]'::jsonb) AS rows
    FROM permitted`.execute(ctx.asSystem.pg);
  const data = result.rows[0];
  if (!data?.allowed)
    return { ok: false as const, reason: "forbidden" as const };
  const rows = data.rows.slice(0, input.limit);
  const last = rows.at(-1);
  const nextCursor =
    data.rows.length > input.limit && last
      ? { createdAt: last.createdAt, id: last.id }
      : null;
  return { ok: true as const, rows, nextCursor };
}

/** Employee-only request list; privileged rows are scoped before leaving the service. */
export async function listCustomerVisitRequestsForStaff(
  ctx: ServiceContext,
  input: {
    limit: number;
    cursor: { createdAt: string; id: string } | null;
    requestId?: string;
    includeCount?: boolean;
  }
) {
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "View" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId" = ${ctx.company.id}
      AND "userId" = ${ctx.auditUserId} AND role = 'employee' FOR SHARE`.execute(
        trx
      );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const result = await sql<{
      id: string;
      customerId: string;
      customerName: string;
      visitTypeId: string;
      visitTypeName: string;
      status: string;
      requestType: string;
      legacyMapped: boolean;
      version: number;
      description: string;
      requesterId: string;
      customerLocationId: string | null;
      customerLocationName: string | null;
      locationDraft: unknown;
      salesOrderId: string | null;
      quoteId: string | null;
      resultVisitId: string | null;
      bookingVersion: number | null;
      reason: string | null;
      createdAt: string;
      windows: Array<{
        rank: number;
        startsAt: string;
        endsAt: string;
        timezone: string;
      }>;
    }>`SELECT r.id, r."customerId", c.name AS "customerName", r."visitTypeId", t.name AS "visitTypeName",
      r.status::text AS status, r."requestType", EXISTS (SELECT 1 FROM "serviceVisitLegacyRequest" m WHERE m."companyId"=r."companyId" AND m."requestId"=r.id) AS "legacyMapped", r.version, r.description, r."requesterId", r."customerLocationId", l.name AS "customerLocationName", r."locationDraft",
      r."salesOrderId", r."quoteId", r."resultVisitId", b.version AS "bookingVersion", r.reason,
      to_char(coalesce(r."sourceSubmittedAt", r."createdAt") AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "createdAt",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('rank', w.rank, 'startsAt', w."startsAt", 'endsAt', w."endsAt", 'timezone', w.timezone) ORDER BY w.rank)
        FROM "serviceVisitRequestWindow" w WHERE w."companyId" = r."companyId" AND w."requestId" = r.id), '[]'::jsonb) AS windows
      FROM "serviceVisitRequest" r JOIN customer c ON c.id = r."customerId" AND c."companyId" = r."companyId"
      JOIN "serviceVisitType" t ON t.id = r."visitTypeId" AND t."companyId" = r."companyId"
      LEFT JOIN "serviceVisitReservation" b ON b.id = r."targetReservationId" AND b."companyId" = r."companyId"
      LEFT JOIN "customerLocation" l ON l.id = r."customerLocationId" AND l."companyId" = r."companyId" AND l."customerId" = r."customerId"
      WHERE r."companyId" = ${ctx.company.id} AND (${input.requestId ?? null}::text IS NULL OR r.id = ${input.requestId ?? null})
        AND (${input.cursor?.createdAt ?? null}::timestamptz IS NULL OR (coalesce(r."sourceSubmittedAt", r."createdAt"), r.id) < (${input.cursor?.createdAt ?? null}::timestamptz, ${input.cursor?.id ?? null}))
      ORDER BY coalesce(r."sourceSubmittedAt", r."createdAt") DESC, r.id DESC LIMIT ${input.limit + 1}`.execute(
      trx
    );
    const count = input.includeCount
      ? await sql<{
          count: string;
        }>`SELECT count(*)::text AS count FROM "serviceVisitRequest"
          WHERE "companyId" = ${ctx.company.id}`.execute(trx)
      : null;
    return {
      ok: true as const,
      rows: result.rows.slice(0, input.limit),
      hasMore: result.rows.length > input.limit,
      count: count ? Number(count.rows[0].count) : null
    };
  });
}

const visitDeliveryReviewValidator = z.strictObject({
  attemptId: z.string().trim().min(1),
  expectedVersion: z.number().int().nonnegative(),
  outcome: z.enum(["delivered", "not_sent"]),
  note: z.string().trim().min(1).max(2000)
});

/**
 * A human records a checked uncertain outcome; this never sends or retries.
 * No route is exposed until the operator flow is implemented and verified.
 */
export async function reviewServiceVisitDeliveryAttempt(
  ctx: ServiceContext,
  raw: unknown
) {
  const parsed = visitDeliveryReviewValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const userId = ctx.actor.userId;
  const companyId = ctx.company.id;
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee = await sql`
      SELECT utc."userId" FROM "userToCompany" utc
      JOIN employee e ON e.id = utc."userId" AND e."companyId" = utc."companyId" AND e.active
      WHERE utc."userId" = ${userId} AND utc."companyId" = ${companyId} AND utc.role = 'employee'
      FOR SHARE OF utc, e`.execute(trx);
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const permission = await sql<{ allowed: boolean }>`
      SELECT util.access_level(${userId}, NULL, ${companyId}, 'service.visits') >= 'Edit'::"permissionLevel" AS allowed`.execute(
      trx
    );
    if (permission.rows[0]?.allowed !== true)
      return { ok: false as const, reason: "forbidden" as const };
    const updated = await sql<{ id: string; version: number }>`
      UPDATE "serviceVisitRequestDeliveryAttempt"
      SET status = ${input.outcome}, "reviewNote" = ${input.note}, "reviewedBy" = ${userId},
        "reviewedAt" = now(), "updatedBy" = ${userId}, "updatedAt" = now(), version = version + 1
      WHERE id = ${input.attemptId} AND "companyId" = ${companyId}
        AND status = 'uncertain' AND version = ${input.expectedVersion}
      RETURNING id, version`.execute(trx);
    if (!updated.rows[0])
      return { ok: false as const, reason: "conflict" as const };
    return {
      ok: true as const,
      id: updated.rows[0].id,
      version: updated.rows[0].version
    };
  });
}

/** Company-scoped, explicitly reconciled scheduling options for request triage. */
export async function getCustomerVisitRequestOptions(
  ctx: ServiceContext,
  input: { limit: number; after: string | null }
) {
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "View" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const companyId = ctx.company.id;
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId" = ${companyId}
      AND "userId" = ${ctx.auditUserId} AND role = 'employee' FOR SHARE`.execute(
        trx
      );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const configuration = await sql<{
      timezone: string;
      morningStart: string;
      morningEnd: string;
      afternoonStart: string;
      afternoonEnd: string;
      dayStart: string;
      dayEnd: string;
    }>`
      SELECT timezone, "morningStart"::text, "morningEnd"::text, "afternoonStart"::text, "afternoonEnd"::text,
        "dayStart"::text, "dayEnd"::text FROM "serviceVisitSlotConfiguration" WHERE "companyId" = ${companyId}`.execute(
      trx
    );
    const resources = await sql<{
      id: string;
      externalId: string;
      resourceType: string;
      name: string;
      crewIds: string[];
    }>`
      SELECT r.id, r."externalId"::text AS "externalId", r."resourceType",
        COALESCE(NULLIF(u."fullName", ''), NULLIF(concat_ws(' ', u."firstName", u."lastName"), ''), c.name, a.name, l.name, r.id) AS name,
        CASE WHEN r."crewId" IS NOT NULL THEN jsonb_build_array(r."crewId")
          WHEN r."employeeId" IS NOT NULL THEN COALESCE((SELECT jsonb_agg(c2.id ORDER BY c2.id)
            FROM crew c2 WHERE c2."companyId" = ${companyId} AND c2.active
              AND r."employeeId" IN (SELECT public.service_visit_crew_member_ids(${companyId}, c2.id))), '[]'::jsonb)
          ELSE '[]'::jsonb END AS "crewIds"
      FROM "serviceVisitResource" r
      LEFT JOIN employee e ON e.id = r."employeeId" AND e."companyId" = r."companyId"
      LEFT JOIN "user" u ON u.id = e.id
      LEFT JOIN crew c ON c.id = r."crewId" AND c."companyId" = r."companyId"
      LEFT JOIN "fixedAsset" a ON a.id = r."fixedAssetId" AND a."companyId" = r."companyId"
      LEFT JOIN location l ON l.id = r."locationId" AND l."companyId" = r."companyId"
      WHERE r."companyId" = ${companyId} AND r.active AND r."verifiedAt" IS NOT NULL
        AND (${input.after}::text IS NULL OR r.id > ${input.after})
        AND ((r."resourceType" = 'person' AND e.active) OR (r."resourceType" IN ('crew', 'contractor') AND c.active)
          OR (r."resourceType" IN ('equipment', 'vehicle') AND a.status IN ('Active', 'Fully Depreciated'))
          OR (r."resourceType" = 'facility' AND l.id IS NOT NULL))
      ORDER BY r.id LIMIT ${input.limit + 1}`.execute(trx);
    const rows = resources.rows.slice(0, input.limit);
    return {
      ok: true as const,
      configuration: configuration.rows[0] ?? null,
      resources: rows,
      nextCursor:
        resources.rows.length > input.limit ? (rows.at(-1)?.id ?? null) : null
    };
  });
}

/** Locations only for the customer of this company-owned request. */
export async function listCustomerVisitRequestLocations(
  ctx: ServiceContext,
  input: { requestId: string; limit: number; after: string | null }
) {
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "View" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee =
      await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId" = ${ctx.company.id}
      AND "userId" = ${ctx.auditUserId} AND role = 'employee' FOR SHARE`.execute(
        trx
      );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const request = await sql<{
      customerId: string;
    }>`SELECT "customerId" FROM "serviceVisitRequest"
      WHERE id = ${input.requestId} AND "companyId" = ${ctx.company.id} FOR SHARE`.execute(
      trx
    );
    if (request.rows.length !== 1)
      return { ok: false as const, reason: "notFound" as const };
    const locations = await sql<{
      id: string;
      name: string;
      addressLine1: string | null;
      city: string | null;
      stateProvince: string | null;
      postalCode: string | null;
    }>`
      SELECT l.id, l.name, a."addressLine1", a.city, a."stateProvince", a."postalCode"
      FROM "customerLocation" l LEFT JOIN address a ON a.id = l."addressId" AND a."companyId" = l."companyId"
      WHERE l."companyId" = ${ctx.company.id} AND l."customerId" = ${request.rows[0].customerId}
        AND (${input.after}::text IS NULL OR l.id > ${input.after})
      ORDER BY l.id LIMIT ${input.limit + 1}`.execute(trx);
    const rows = locations.rows.slice(0, input.limit);
    return {
      ok: true as const,
      locations: rows,
      nextCursor:
        locations.rows.length > input.limit ? (rows.at(-1)?.id ?? null) : null
    };
  });
}

const sourceConfirmation = z.object({
  id: z.string().uuid(),
  booking_id: z.string().uuid(),
  party_kind: z.string(),
  party_ref: z.string(),
  status: z.enum(["pending", "accepted", "declined", "expired"]),
  reason: z.string().nullable(),
  version: z.number().int(),
  responded_at: z.string().nullable(),
  created_at: z.string(),
  updated_at: z.string(),
  cita_reservas: z.object({
    id: z.string().uuid(),
    cita_id: z.string().uuid(),
    citas: z.object({ id: z.string().uuid(), empresa_id: z.string().uuid() })
  })
});

const reconciliationInput = z
  .object({
    confirmationId: z.string().uuid(),
    legacyCompanyId: z.string().uuid(),
    expectedVersion: z.number().int()
  })
  .strict();

/** Import exactly one source row against an already reconciled reservation.
 * A changed source row conflicts, and the read is not a coverage certificate. */
export async function reconcileLegacyVisitConfirmation(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = reconciliationInput.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "settings.integrations": "Edit" })
  ) {
    return { ok: false as const, reason: "forbidden" as const };
  }
  const input = parsed.data;
  const response = await legacy
    .from("cita_confirmaciones")
    .select(
      "id,booking_id,party_kind,party_ref,status,reason,version,responded_at,created_at,updated_at,cita_reservas!inner(id,cita_id,citas!inner(id,empresa_id))"
    )
    .eq("id", input.confirmationId)
    .limit(2);
  if (response.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (response.data?.length !== 1)
    return { ok: false as const, reason: "validation" as const };
  const sourceResult = sourceConfirmation.safeParse(response.data[0]);
  if (!sourceResult.success)
    return { ok: false as const, reason: "validation" as const };
  const source = sourceResult.data;
  if (
    source.id !== input.confirmationId ||
    source.booking_id !== source.cita_reservas.id ||
    source.cita_reservas.cita_id !== source.cita_reservas.citas.id ||
    source.cita_reservas.citas.empresa_id !== input.legacyCompanyId ||
    source.version !== input.expectedVersion
  ) {
    return { ok: false as const, reason: "conflict" as const };
  }
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const companyId = ctx.company.id;
    const employee = await sql`SELECT "userId" FROM "userToCompany"
      WHERE "companyId" = ${companyId} AND "userId" = ${ctx.auditUserId}
      AND role = 'employee' FOR SHARE`.execute(trx);
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const reservation = await sql<{
      id: string;
    }>`SELECT b.id FROM "serviceVisitReservation" b
      JOIN "serviceVisit" v ON v.id = b."serviceVisitId" AND v."companyId" = b."companyId"
      JOIN "serviceVisitLegacyCustomer" c ON c."companyId" = v."companyId"
        AND c."customerId" = v."customerId" AND c."legacyCompanyId" = ${input.legacyCompanyId}::uuid
      JOIN "serviceVisitLegacyAppointment" a ON a."companyId" = v."companyId"
        AND a."externalId" = ${source.cita_reservas.cita_id}::uuid
        AND a."externalId" = public.service_visit_legacy_appointment_id(v."companyId",v.id)
      WHERE b."companyId" = ${companyId} AND b.integration = 'legacy-citas'
        AND b."externalId" = ${source.booking_id}::uuid
      FOR UPDATE OF b FOR SHARE OF v, c, a`.execute(trx);
    if (reservation.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const reservationId = reservation.rows[0].id;
    const locks = [
      JSON.stringify(["legacy-confirmation", companyId, source.id]),
      JSON.stringify([
        "legacy-confirmation-party",
        companyId,
        reservationId,
        source.party_kind,
        source.party_ref
      ])
    ].sort();
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(lock_key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(locks)}::jsonb) AS lock_key ORDER BY lock_key`.execute(
      trx
    );
    const existing = await sql<{ matches: boolean }>`SELECT
      ("reservationId" = ${reservationId} AND "externalId" = ${source.id}::uuid
       AND "partyType" = ${source.party_kind} AND "partyRef" = ${source.party_ref}
       AND status = ${source.status} AND reason IS NOT DISTINCT FROM ${source.reason}
       AND version = ${source.version} AND "respondedAt" IS NOT DISTINCT FROM ${source.responded_at}::timestamptz
       AND "sourceCreatedAt" = ${source.created_at}::timestamptz
       AND "sourceUpdatedAt" = ${source.updated_at}::timestamptz) AS matches
      FROM "serviceVisitLegacyConfirmation" WHERE "companyId" = ${companyId}
        AND ("externalId" = ${source.id}::uuid OR ("reservationId" = ${reservationId}
             AND "partyType" = ${source.party_kind} AND "partyRef" = ${source.party_ref}))
      FOR UPDATE`.execute(trx);
    if (existing.rows.length)
      return existing.rows.length === 1 && existing.rows[0].matches
        ? { ok: true as const, coverageProven: false as const }
        : { ok: false as const, reason: "conflict" as const };
    await sql`INSERT INTO "serviceVisitLegacyConfirmation"
      ("companyId", "reservationId", "externalId", "partyType", "partyRef", status, reason, version,
       "respondedAt", "sourceCreatedAt", "sourceUpdatedAt", "createdBy")
      VALUES (${companyId}, ${reservationId}, ${source.id}::uuid, ${source.party_kind}, ${source.party_ref},
        ${source.status}, ${source.reason}, ${source.version}, ${source.responded_at}::timestamptz,
        ${source.created_at}::timestamptz, ${source.updated_at}::timestamptz, ${ctx.auditUserId})`.execute(
      trx
    );
    return { ok: true as const, coverageProven: false as const };
  });
}

const legacyCustomerConfirmationCommandValidator = z
  .strictObject({
    bookingId: z.string().uuid(),
    response: z.enum(["accepted", "declined"]),
    expectedVersion: z.number().int().nonnegative().default(0),
    reason: z.string().trim().max(2000).nullable(),
    idempotencyKey: z.string().trim().min(8).max(200)
  })
  .refine((value) => value.response !== "declined" || Boolean(value.reason));

/**
 * Internal command primitive. It is not an HTTP boundary: a caller must verify
 * the source token immediately before calling it, and must not expose it until
 * source confirmation coverage and the single-writer cutover are proven.
 */
export async function respondLegacyCustomerVisitConfirmation(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  raw: unknown
) {
  const parsed = legacyCustomerConfirmationCommandValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  const input = parsed.data;
  const payload = JSON.stringify({
    bookingId: input.bookingId,
    response: input.response,
    expectedVersion: input.expectedVersion,
    reason: input.reason,
    partyRef: actor.legacyClientId
  });
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor)))
      return { ok: false as const, reason: "forbidden" as const };
    const key = JSON.stringify([
      "legacy-confirmation-command",
      actor.companyId,
      actor.userId,
      input.idempotencyKey
    ]);
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`.execute(
      trx
    );
    const prior = await sql<{
      matches: boolean;
      version: number;
    }>`SELECT payload = ${payload}::jsonb AS matches, version
      FROM "serviceVisitConfirmationCommand" WHERE "companyId" = ${actor.companyId}
      AND "actorId" = ${actor.userId} AND "idempotencyKey" = ${input.idempotencyKey}`.execute(
      trx
    );
    if (prior.rows.length)
      return prior.rows[0].matches
        ? { ok: true as const, version: prior.rows[0].version }
        : { ok: false as const, reason: "conflict" as const };
    const booking = await sql<{
      id: string;
    }>`SELECT b.id FROM "serviceVisitReservation" b
      JOIN "serviceVisit" v ON v.id = b."serviceVisitId" AND v."companyId" = b."companyId"
      WHERE b."companyId" = ${actor.companyId} AND b.integration = 'legacy-citas'
      AND b."externalId" = ${input.bookingId}::uuid AND v."customerId" = ${actor.customerId}
      AND b.status IN ('tentative', 'scheduled', 'dispatched') FOR UPDATE OF b FOR SHARE OF v`.execute(
      trx
    );
    if (booking.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const confirmation = await sql<{
      id: string;
      status: string;
      version: number;
    }>`SELECT id, status, version
      FROM "serviceVisitLegacyConfirmation" WHERE "companyId" = ${actor.companyId}
      AND "reservationId" = ${booking.rows[0].id} AND "partyType" = 'customer'
      AND "partyRef" = ${actor.legacyClientId} FOR UPDATE`.execute(trx);
    // Missing history is not evidence that no source confirmation existed.
    if (confirmation.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const current = confirmation.rows[0];
    if (current.version !== input.expectedVersion)
      return { ok: false as const, reason: "conflict" as const };
    const updated = await sql<{
      version: number;
    }>`UPDATE "serviceVisitLegacyConfirmation"
      SET status = ${input.response}, reason = ${input.reason}, version = version + 1,
          "respondedAt" = now(), "updatedBy" = ${actor.userId}, "updatedAt" = now()
      WHERE id = ${current.id} AND "companyId" = ${actor.companyId} AND version = ${input.expectedVersion}
      RETURNING version`.execute(trx);
    if (updated.rows.length !== 1)
      return { ok: false as const, reason: "conflict" as const };
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitConfirmationCommand"
      ("companyId", "confirmationId", "actorId", "idempotencyKey", payload, "fromStatus", "toStatus", version, "createdBy")
      VALUES (${actor.companyId}, ${current.id}, ${actor.userId}, ${input.idempotencyKey}, ${payload}::jsonb,
        ${current.status}, ${input.response}, ${updated.rows[0].version}, ${actor.userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitConfirmationDelivery" ("companyId", "commandId", "createdBy")
      VALUES (${actor.companyId}, ${command.rows[0].id}, ${actor.userId})`.execute(
      trx
    );
    return { ok: true as const, version: updated.rows[0].version };
  });
}

/** Same source-coverage and single-writer prerequisites as the command above. */
export async function readLegacyCustomerVisitConfirmation(
  db: Kysely<KyselyDatabase>,
  actor: LegacyVisitCustomer,
  rawBookingId: unknown
) {
  const parsed = z.string().uuid().safeParse(rawBookingId);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  return db.transaction().execute(async (trx) => {
    if (!(await lockLegacyVisitCustomer(trx, actor)))
      return { ok: false as const, reason: "forbidden" as const };
    const booking = await sql<{
      id: string;
    }>`SELECT b.id FROM "serviceVisitReservation" b
      JOIN "serviceVisit" v ON v.id = b."serviceVisitId" AND v."companyId" = b."companyId"
      WHERE b."companyId" = ${actor.companyId} AND b.integration = 'legacy-citas'
      AND b."externalId" = ${parsed.data}::uuid AND v."customerId" = ${actor.customerId}
      FOR SHARE OF b, v`.execute(trx);
    if (booking.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const result = await sql<{
      status: string;
      reason: string | null;
      version: number;
      respondedAt: string | null;
    }>`
      SELECT status, reason, version, to_char("respondedAt" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "respondedAt" FROM "serviceVisitLegacyConfirmation"
      WHERE "companyId" = ${actor.companyId} AND "reservationId" = ${booking.rows[0].id}
        AND "partyType" = 'customer' AND "partyRef" = ${actor.legacyClientId} FOR SHARE`.execute(
      trx
    );
    if (result.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    return { ok: true as const, confirmation: result.rows[0] };
  });
}

/** The legacy contract has one active holder and no substitute. */
export async function getLegacyChangeAuthority(legacy: SupabaseClient | null) {
  if (!legacy) return { ok: false as const, reason: "unavailable" as const };
  const source = await Promise.resolve(
    legacy
      .from("backoffice_users")
      .select("id,auth_user_id,role,active,puede_autorizar", { count: "exact" })
      .eq("active", true)
      .eq("puede_autorizar", true)
      .limit(2)
      .abortSignal(AbortSignal.timeout(5_000))
  ).catch(() => null);
  if (!source || source.error || typeof source.count !== "number")
    return { ok: false as const, reason: "unavailable" as const };
  const row = z
    .object({
      id: z.uuid(),
      auth_user_id: z.uuid(),
      role: z.literal("admin"),
      active: z.literal(true),
      puede_autorizar: z.literal(true)
    })
    .safeParse(source.data?.[0]);
  if (source.count !== 1 || source.data?.length !== 1 || !row.success)
    return { ok: false as const, reason: "forbidden" as const };
  return {
    ok: true as const,
    legacyBackofficeUserId: row.data.id.toLowerCase(),
    authUserId: row.data.auth_user_id.toLowerCase()
  };
}

/** Legacy owns the `autoriza` permission until Users and Citas cut over. */
export async function checkLegacyChangeAuthorizer(
  ctx: ServiceContext,
  legacy: SupabaseClient | null
) {
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !z.uuid().safeParse(ctx.actor.userId).success
  )
    return { ok: false as const, reason: "forbidden" as const };
  const authority = await getLegacyChangeAuthority(legacy);
  if (!authority.ok) return authority;
  if (authority.authUserId !== ctx.actor.userId.toLowerCase())
    return { ok: false as const, reason: "forbidden" as const };
  return {
    ok: true as const,
    legacyBackofficeUserId: authority.legacyBackofficeUserId
  };
}

/** The legacy customer source uses the same key space for initial requests and changes. */
export async function lockCustomerRequestKeys(
  trx: Transaction<KyselyDatabase>,
  keys: string[]
) {
  for (const key of [...new Set(keys)].sort()) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["legacy-citas", "customer-request", key])}, 0))`.execute(
      trx
    );
  }
}

/** Detect a collision without returning any other customer's records. */
export async function hasForeignCustomerRequestKey(
  trx: Transaction<KyselyDatabase>,
  actor: {
    companyId: string;
    customerId: string;
    legacyCompanyId: string;
    legacyClientId: string;
  },
  key: string
) {
  const found = await sql<{ foreign: boolean }>`SELECT
    EXISTS (SELECT 1 FROM "serviceVisitLegacyRequestSnapshot" s
      WHERE s.snapshot->>'source'='customer' AND s.snapshot->>'idempotency_key'=${key}
        AND (s."companyId" IS DISTINCT FROM ${actor.companyId}
          OR s."customerId" IS DISTINCT FROM ${actor.customerId}
          OR s."legacyCompanyId" IS DISTINCT FROM ${actor.legacyCompanyId}::uuid
          OR s.snapshot->>'requester_kind' IS DISTINCT FROM 'customer'
          OR s.snapshot->>'requester_id' IS DISTINCT FROM ${actor.legacyClientId}))
    OR EXISTS (SELECT 1 FROM "serviceVisitRequestCommand" c
      WHERE c."actorType"='customer' AND c.operation='submit' AND c."idempotencyKey"=${key}
        AND (c."companyId" IS DISTINCT FROM ${actor.companyId} OR c."actorId" IS DISTINCT FROM ${actor.legacyClientId})) AS foreign`.execute(
    trx
  );
  return found.rows[0]?.foreign !== false;
}

export async function lockSourceMapping(
  trx: Transaction<KyselyDatabase>,
  ctx: ServiceContext,
  legacyCompanyId: string,
  userId: string
) {
  // Customer deletion locks the customer before its mappings. Discover the
  // candidate first, then take that same order and recheck every condition.
  const candidate = await sql<{
    customerId: string;
  }>`SELECT "customerId" FROM "serviceVisitLegacyCustomer"
    WHERE "companyId"=${ctx.company.id} AND "legacyCompanyId"=${legacyCompanyId}::uuid`.execute(
    trx
  );
  const customerId = candidate.rows[0]?.customerId;
  if (candidate.rows.length !== 1 || !customerId) return null;
  const customer =
    await sql`SELECT id FROM customer WHERE id=${customerId} AND "companyId"=${ctx.company.id} FOR SHARE`.execute(
      trx
    );
  if (customer.rows.length !== 1) return null;
  const result = await sql<{
    customerId: string;
  }>`SELECT m."customerId" FROM "serviceVisitLegacyCustomer" m
    JOIN "userToCompany" u ON u."companyId"=m."companyId" AND u."userId"=${userId} AND u.role='employee'
    JOIN employee e ON e.id=u."userId" AND e."companyId"=u."companyId" AND e.active
    WHERE m."companyId"=${ctx.company.id} AND m."legacyCompanyId"=${legacyCompanyId}::uuid AND m."customerId"=${customerId}
      AND util.access_level(${userId},NULL,m."companyId",'settings.integrations') >= 'Edit'::"permissionLevel"
    FOR SHARE OF m,u,e`.execute(trx);
  return result.rows.length === 1 ? (result.rows[0]?.customerId ?? null) : null;
}

/** Internal migration staging only; no public route, import or certification.
 * Source pages are independently committed and replayed only if their JSON
 * values match. Conflicting evidence rolls back its entire page. */
export async function stageFrozenLegacyRequestHistory(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const input = z.strictObject({ legacyCompanyId: z.uuid() }).safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.auditUserId !== ctx.actor.userId ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const userId = ctx.actor.userId,
    legacyCompanyId = input.data.legacyCompanyId.toLowerCase();
  try {
    const authorized = await ctx.asSystem.pg
      .transaction()
      .execute((trx) => lockSourceMapping(trx, ctx, legacyCompanyId, userId));
    if (!authorized)
      return { ok: false as const, reason: "forbidden" as const };
    const result = await scanFrozenLegacyRequests(
      legacy,
      ctx.company.id,
      legacyCompanyId,
      async (rows) => {
        await ctx.asSystem.pg.transaction().execute(async (trx) => {
          const officeKeys = [
            ...new Set(
              rows
                .filter((row) => row.source === "backoffice")
                .map((row) => row.idempotency_key)
            )
          ].sort();
          const customerKeys = [
            ...new Set(
              rows
                .filter((row) => row.source === "customer")
                .map((row) => row.idempotency_key)
            )
          ].sort();
          await lockOfficeRequestKeys(trx, officeKeys);
          await lockCustomerRequestKeys(trx, customerKeys);
          if (officeKeys.length) {
            const existing =
              await sql`SELECT 1 FROM "serviceVisitRequestCommand"
              WHERE "actorType"='employee' AND operation IN ('office_cancellation_submit','office_reschedule_submit')
                AND "idempotencyKey" = ANY(${officeKeys}::text[]) LIMIT 1`.execute(
                trx
              );
            if (existing.rows.length)
              throw new Error("SOURCE_OFFICE_KEY_CONFLICT");
          }
          if (customerKeys.length) {
            const existing =
              await sql`SELECT 1 FROM "serviceVisitRequestCommand"
              WHERE "actorType"='customer' AND operation='submit'
                AND "idempotencyKey" = ANY(${customerKeys}::text[]) LIMIT 1`.execute(
                trx
              );
            if (existing.rows.length)
              throw new Error("SOURCE_CUSTOMER_KEY_CONFLICT");
          }
          const customerId = await lockSourceMapping(
            trx,
            ctx,
            legacyCompanyId,
            userId
          );
          if (!customerId || customerId !== authorized)
            throw new Error("SOURCE_MAPPING_CHANGED");
          const payload = JSON.stringify(rows);
          await sql`INSERT INTO "serviceVisitLegacyRequestSnapshot"
          ("companyId","customerId","legacyCompanyId","externalRequestId","sourceVersion",snapshot,"createdBy")
          SELECT ${ctx.company.id},${customerId},${legacyCompanyId}::uuid,(item->>'id')::uuid,
            (item->>'version')::integer,item,${userId}
          FROM jsonb_array_elements(${payload}::jsonb) AS item
          ORDER BY (item->>'id')::uuid
          ON CONFLICT ("companyId","legacyCompanyId","externalRequestId") DO NOTHING`.execute(
            trx
          );
          const matches = await sql<{
            count: number;
          }>`SELECT count(*)::integer AS count
          FROM jsonb_array_elements(${payload}::jsonb) AS item
          JOIN "serviceVisitLegacyRequestSnapshot" s ON s."companyId"=${ctx.company.id}
            AND s."legacyCompanyId"=${legacyCompanyId}::uuid AND s."customerId"=${customerId}
            AND s."externalRequestId"=(item->>'id')::uuid AND s."sourceVersion"=(item->>'version')::integer AND s.snapshot=item`.execute(
            trx
          );
          if (matches.rows[0]?.count !== rows.length)
            throw new Error("SOURCE_SNAPSHOT_CONFLICT");
        });
      }
    );
    if (!result.ok) return result;
    const count = await ctx.asSystem.pg.transaction().execute(async (trx) => {
      if (
        (await lockSourceMapping(trx, ctx, legacyCompanyId, userId)) !==
        authorized
      )
        return null;
      const found = await sql<{
        count: string;
      }>`SELECT count(*)::text AS count FROM "serviceVisitLegacyRequestSnapshot"
        WHERE "companyId"=${ctx.company.id} AND "legacyCompanyId"=${legacyCompanyId}::uuid AND "customerId"=${authorized}`.execute(
        trx
      );
      return found.rows[0]?.count ?? null;
    });
    if (count !== String(result.count))
      return { ok: false as const, reason: "incomplete" as const };
    return {
      ok: true as const,
      count: result.count,
      coverageProven: false as const
    };
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}

const resolvedWorksite = z.object({
  name: z.string().min(1),
  address: z.record(z.string(), z.unknown()),
  timezone: z.string().min(1),
  resolutionStatus: z.literal("resolved"),
  active: z.boolean()
});

/** Import one initial, unbooked customer request. More complex history stays
 * staged until its appointment, booking and original decisions are reconciled. */
export async function importFrozenInitialLegacyRequest(
  ctx: ServiceContext,
  raw: unknown
) {
  const input = z
    .strictObject({ legacyCompanyId: z.uuid(), externalRequestId: z.uuid() })
    .safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.auditUserId !== ctx.actor.userId ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const userId = ctx.actor.userId,
    companyId = input.data.legacyCompanyId.toLowerCase();
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const customerId = await lockSourceMapping(trx, ctx, companyId, userId);
      if (!customerId)
        return { ok: false as const, reason: "forbidden" as const };
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([
        ctx.company.id,
        "legacy-request-import",
        input.data.externalRequestId.toLowerCase()
      ])}, 0))`.execute(trx);
      const snapshots = await sql<{
        id: string;
        snapshot: unknown;
      }>`SELECT id,snapshot FROM "serviceVisitLegacyRequestSnapshot"
        WHERE "companyId"=${ctx.company.id} AND "customerId"=${customerId} AND "legacyCompanyId"=${companyId}::uuid
          AND "externalRequestId"=${input.data.externalRequestId}::uuid FOR SHARE`.execute(
        trx
      );
      const staged = snapshots.rows[0];
      if (snapshots.rows.length !== 1 || !staged)
        return { ok: false as const, reason: "unreconciled" as const };
      const parsed = frozenLegacyRequestSchema.safeParse(staged.snapshot);
      if (!parsed.success)
        return { ok: false as const, reason: "unreconciled" as const };
      const source = parsed.data;
      if (
        source.request_kind !== "initial" ||
        source.cita_id !== null ||
        source.booking_id !== null ||
        source.requester_kind !== "customer" ||
        !source.requester_id ||
        source.context.worksite_resolution !== "resolved" ||
        source.windows.length === 0 ||
        ![
          "submitted",
          "under_review",
          "rejected",
          "withdrawn",
          "expired"
        ].includes(source.status)
      )
        return { ok: false as const, reason: "unreconciled" as const };
      try {
        for (const window of source.windows)
          new Intl.DateTimeFormat("en", { timeZone: window.timezone }).format();
      } catch {
        return { ok: false as const, reason: "unreconciled" as const };
      }
      const existing = await sql<{
        id: string;
        snapshotId: string | null;
      }>`SELECT r.id,r."requestPayload"->>'legacySnapshotId' AS "snapshotId"
        FROM "serviceVisitLegacyRequest" m JOIN "serviceVisitRequest" r ON r.id=m."requestId" AND r."companyId"=m."companyId"
        WHERE m."companyId"=${ctx.company.id} AND m."externalRequestId"=${source.id}::uuid AND r."customerId"=${customerId}
        FOR SHARE OF m,r`.execute(trx);
      if (existing.rows.length) {
        const row = existing.rows[0];
        return existing.rows.length === 1 && row?.snapshotId === staged.id
          ? { ok: true as const, id: row.id, created: false as const }
          : { ok: false as const, reason: "conflict" as const };
      }
      const identityCandidate = await sql<{
        userId: string;
      }>`SELECT i."userId" FROM "serviceVisitLegacyIdentity" i
        WHERE i."companyId"=${ctx.company.id} AND i."customerId"=${customerId} AND i."legacyCompanyId"=${companyId}::uuid
          AND i."legacyClientId"::text=${source.requester_id}`.execute(trx);
      const accountId = identityCandidate.rows[0]?.userId;
      if (identityCandidate.rows.length !== 1 || !accountId)
        return { ok: false as const, reason: "unreconciled" as const };
      const account =
        await sql`SELECT id FROM "customerAccount" WHERE id=${accountId} AND "companyId"=${ctx.company.id}
        AND "customerId"=${customerId} FOR SHARE`.execute(trx);
      const identity = await sql`SELECT id FROM "serviceVisitLegacyIdentity"
        WHERE "companyId"=${ctx.company.id} AND "customerId"=${customerId} AND "legacyCompanyId"=${companyId}::uuid
          AND "legacyClientId"::text=${source.requester_id} AND "userId"=${accountId} FOR SHARE`.execute(
        trx
      );
      if (account.rows.length !== 1 || identity.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const type = await sql<{
        id: string;
      }>`SELECT t.id FROM "serviceVisitLegacyType" m
        JOIN "serviceVisitType" t ON t.id=m."visitTypeId" AND t."companyId"=m."companyId"
        WHERE m."companyId"=${ctx.company.id} AND m."externalCode"=${source.tipo_code}
          AND t.kind::text=CASE m."externalCode" WHEN 'toma_de_medidas' THEN 'Measurement' WHEN 'instalacion' THEN 'Installation'
            WHEN 'servicio' THEN 'Service' WHEN 'entrega' THEN 'Delivery' WHEN 'recoleccion' THEN 'Pickup' END FOR SHARE OF t`.execute(
        trx
      );
      // Match request creation's type → order → site → contact → quote order.
      const order =
        source.pedido_id === null
          ? null
          : await sql<{
              id: string;
            }>`SELECT o.id FROM "serviceVisitLegacyOrder" m
        JOIN "salesOrder" o ON o.id=m."salesOrderId" AND o."companyId"=m."companyId" AND o."customerId"=m."customerId"
        WHERE m."companyId"=${ctx.company.id} AND m."customerId"=${customerId} AND m."externalId"=${source.pedido_id}::uuid FOR UPDATE OF o`.execute(
              trx
            );
      const location = await sql<{
        id: string;
        observed: unknown;
      }>`SELECT l.id,m."sourceSnapshot" AS observed FROM "serviceVisitLegacyLocation" m
        JOIN "customerLocation" l ON l.id=m."customerLocationId" AND l."companyId"=m."companyId" AND l."customerId"=m."customerId"
        WHERE m."companyId"=${ctx.company.id} AND m."customerId"=${customerId} AND m."externalId"=${source.obra_id}::uuid
          AND m."sourceObservedAt" IS NOT NULL AND m."sourceSnapshot"->>'resolutionStatus'='resolved' FOR SHARE OF l`.execute(
        trx
      );
      if (
        type.rows.length !== 1 ||
        !type.rows[0] ||
        location.rows.length !== 1 ||
        !location.rows[0] ||
        !resolvedWorksite.safeParse(location.rows[0].observed).success
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const contact =
        source.contacto_id === null
          ? null
          : await sql<{
              id: string;
            }>`SELECT c.id FROM "serviceVisitLegacyContact" m
        JOIN "customerContact" c ON c.id=m."customerContactId" AND c."companyId"=m."companyId" AND c."customerId"=m."customerId"
        WHERE m."companyId"=${ctx.company.id} AND m."customerId"=${customerId} AND m."externalId"=${source.contacto_id}::uuid FOR SHARE OF c`.execute(
              trx
            );
      const quote =
        source.cotizacion_id === null
          ? null
          : await sql<{
              id: string;
            }>`SELECT q.id FROM "serviceVisitLegacyQuote" m
        JOIN quote q ON q.id=m."quoteId" AND q."companyId"=m."companyId" AND q."customerId"=m."customerId"
        WHERE m."companyId"=${ctx.company.id} AND m."customerId"=${customerId} AND m."externalId"=${source.cotizacion_id}::uuid FOR SHARE OF q`.execute(
              trx
            );
      if (
        (contact && contact.rows.length !== 1) ||
        (order && order.rows.length !== 1) ||
        (quote && quote.rows.length !== 1)
      )
        return { ok: false as const, reason: "unreconciled" as const };
      // Recheck source mappings only after the target rows are locked, the
      // same order used by the reference reconciler and request creation.
      const typeMapping =
        await sql`SELECT id FROM "serviceVisitLegacyType" WHERE "companyId"=${ctx.company.id}
        AND "externalCode"=${source.tipo_code} AND "visitTypeId"=${type.rows[0].id} FOR SHARE`.execute(
          trx
        );
      const siteMapping =
        await sql`SELECT id FROM "serviceVisitLegacyLocation" WHERE "companyId"=${ctx.company.id}
        AND "customerId"=${customerId} AND "externalId"=${source.obra_id}::uuid AND "customerLocationId"=${location.rows[0].id}
        AND "sourceObservedAt" IS NOT NULL AND "sourceSnapshot"=${JSON.stringify(location.rows[0].observed)}::jsonb FOR SHARE`.execute(
          trx
        );
      const contactMapping = contact
        ? await sql`SELECT id FROM "serviceVisitLegacyContact" WHERE "companyId"=${ctx.company.id}
        AND "customerId"=${customerId} AND "externalId"=${source.contacto_id}::uuid AND "customerContactId"=${contact.rows[0]?.id} FOR SHARE`.execute(
            trx
          )
        : null;
      const orderMapping = order
        ? await sql`SELECT id FROM "serviceVisitLegacyOrder" WHERE "companyId"=${ctx.company.id}
        AND "customerId"=${customerId} AND "externalId"=${source.pedido_id}::uuid AND "salesOrderId"=${order.rows[0]?.id} FOR SHARE`.execute(
            trx
          )
        : null;
      const quoteMapping = quote
        ? await sql`SELECT id FROM "serviceVisitLegacyQuote" WHERE "companyId"=${ctx.company.id}
        AND "customerId"=${customerId} AND "externalId"=${source.cotizacion_id}::uuid AND "quoteId"=${quote.rows[0]?.id} FOR SHARE`.execute(
            trx
          )
        : null;
      if (
        typeMapping.rows.length !== 1 ||
        siteMapping.rows.length !== 1 ||
        (contactMapping && contactMapping.rows.length !== 1) ||
        (orderMapping && orderMapping.rows.length !== 1) ||
        (quoteMapping && quoteMapping.rows.length !== 1)
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const collision =
        await sql`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${ctx.company.id}
        AND "requesterType"='customer' AND "requesterId"=${source.requester_id} AND "requestType"='initial'
        AND "idempotencyKey"=${source.idempotency_key} FOR UPDATE`.execute(trx);
      if (collision.rows.length)
        return { ok: false as const, reason: "conflict" as const };
      const inserted = await sql<{
        id: string;
      }>`INSERT INTO "serviceVisitRequest"
        ("companyId","customerId","visitTypeId","requestType",source,"sourceRef","requesterType","requesterId",
          "customerLocationId","customerContactId","salesOrderId","quoteId",description,context,status,version,reason,
          "idempotencyKey","requestPayload","createdBy","sourceSubmittedAt","sourceSnapshotId")
        VALUES (${ctx.company.id},${customerId},${type.rows[0].id},'initial',${source.source},${source.source_ref},'customer',${source.requester_id},
          ${location.rows[0].id},${contact?.rows[0]?.id ?? null},${order?.rows[0]?.id ?? null},${quote?.rows[0]?.id ?? null},
          ${source.description},${JSON.stringify(source.context)}::jsonb,${source.status}::"serviceVisitRequestStatus",${source.version},${source.reason},
          ${source.idempotency_key},${JSON.stringify({ legacySnapshotId: staged.id })}::jsonb,${userId},${source.submitted_at}::timestamptz,${staged.id}) RETURNING id`.execute(
        trx
      );
      const row = inserted.rows[0];
      if (inserted.rows.length !== 1 || !row)
        throw new Error("LEGACY_REQUEST_INSERT_FAILED");
      await sql`INSERT INTO "serviceVisitRequestWindow" ("companyId","requestId",rank,"startsAt","endsAt",timezone,"createdBy")
        SELECT ${ctx.company.id},${row.id},w.rank,w.starts_at,w.ends_at,w.timezone,${userId}
        FROM jsonb_to_recordset(${JSON.stringify(source.windows)}::jsonb)
          AS w(rank smallint,starts_at timestamptz,ends_at timestamptz,timezone text)`.execute(
        trx
      );
      await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId","requestId","externalRequestId","createdBy")
        VALUES (${ctx.company.id},${row.id},${source.id}::uuid,${userId})`.execute(
        trx
      );
      return { ok: true as const, id: row.id, created: true as const };
    });
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}

/** Legacy backoffice request keys share one namespace across companies. */
export async function lockOfficeRequestKeys(
  trx: Transaction<KyselyDatabase>,
  keys: string[]
) {
  for (const key of [...new Set(keys)].sort()) {
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify(["legacy-citas", "backoffice-request", key])}, 0))`.execute(
      trx
    );
  }
}

/** Return no foreign record or identifier to the caller. The source must be
 * completely staged and fenced before this check can certify old keys. */
export async function inspectOfficeRequestKey(
  trx: Transaction<KyselyDatabase>,
  companyId: string,
  operation: "office_cancellation_submit" | "office_reschedule_submit",
  key: string
) {
  const result = await sql<{ historical: boolean; competing: boolean }>`SELECT
    EXISTS (SELECT 1 FROM "serviceVisitLegacyRequestSnapshot"
      WHERE snapshot->>'source'='backoffice' AND snapshot->>'idempotency_key'=${key}) AS historical,
    EXISTS (SELECT 1 FROM "serviceVisitRequestCommand"
      WHERE "actorType"='employee' AND operation IN ('office_cancellation_submit','office_reschedule_submit')
        AND "idempotencyKey"=${key} AND ("companyId"<>${companyId} OR operation<>${operation})) AS competing`.execute(
    trx
  );
  return result.rows[0];
}

export const officeCancellationValidator = z.strictObject({
  bookingId: z.uuid().transform((value) => value.toLowerCase()),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(8).max(200)
});

/** Preserve the legacy office request; source staff must be fenced at cutover. */
export async function requestOfficeCancellation(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = officeCancellationValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !ctx.can({ "service.visits": "Edit" }) ||
    !z.uuid().safeParse(ctx.actor.userId).success
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data,
    companyId = ctx.company.id,
    userId = ctx.actor.userId;
  const source = await Promise.resolve(
    legacy
      .from("backoffice_users")
      .select("id,auth_user_id,role,active", { count: "exact" })
      .eq("auth_user_id", userId)
      .limit(2)
      .abortSignal(AbortSignal.timeout(5_000))
  ).catch(() => null);
  if (!source || source.error || typeof source.count !== "number")
    return { ok: false as const, reason: "unavailable" as const };
  const sourceActor = z
    .object({
      id: z.uuid(),
      auth_user_id: z.uuid(),
      role: z.enum(["admin", "executive"]),
      active: z.literal(true)
    })
    .safeParse(source.data?.[0]);
  if (
    source.count !== 1 ||
    source.data?.length !== 1 ||
    !sourceActor.success ||
    sourceActor.data.auth_user_id.toLowerCase() !== userId.toLowerCase()
  )
    return { ok: false as const, reason: "forbidden" as const };
  const legacyActorId = sourceActor.data.id.toLowerCase();
  const payload = JSON.stringify({ ...input, legacyActorId });
  return ctx.asSystem.pg.transaction().execute(async (trx) => {
    const employee =
      await sql`SELECT e.id FROM employee e JOIN "userToCompany" u
      ON u."companyId"=e."companyId" AND u."userId"=e.id AND u.role='employee'
      WHERE e."companyId"=${companyId} AND e.id=${userId} AND e.active FOR SHARE OF e,u`.execute(
        trx
      );
    if (employee.rows.length !== 1)
      return { ok: false as const, reason: "forbidden" as const };
    const permission = await sql<{
      allowed: boolean;
    }>`SELECT util.access_level(${userId},NULL,${companyId},'service.visits') >= 'Edit'::"permissionLevel" AS allowed`.execute(
      trx
    );
    if (permission.rows[0]?.allowed !== true)
      return { ok: false as const, reason: "forbidden" as const };
    await lockOfficeRequestKeys(trx, [input.idempotencyKey]);
    const key = await inspectOfficeRequestKey(
      trx,
      companyId,
      "office_cancellation_submit",
      input.idempotencyKey
    );
    if (!key || key.historical)
      return { ok: false as const, reason: "unavailable" as const };
    if (key.competing)
      return { ok: false as const, reason: "conflict" as const };
    const prior = await sql<{
      matches: boolean;
      result: { id: string };
    }>`SELECT ("actorId"=${userId} AND payload=${payload}::jsonb) AS matches,result
      FROM "serviceVisitRequestCommand" WHERE "companyId"=${companyId} AND "actorType"='employee'
        AND operation='office_cancellation_submit' AND "idempotencyKey"=${input.idempotencyKey}`.execute(
      trx
    );
    if (prior.rows.length)
      return prior.rows.length === 1 && prior.rows[0].matches
        ? { ok: true as const, ...prior.rows[0].result }
        : { ok: false as const, reason: "conflict" as const };
    const candidate = await sql<{
      visitId: string;
    }>`SELECT "serviceVisitId" AS "visitId" FROM "serviceVisitReservation"
      WHERE "companyId"=${companyId} AND integration='legacy-citas' AND "externalId"=${input.bookingId}::uuid`.execute(
      trx
    );
    if (candidate.rows.length !== 1 || !candidate.rows[0])
      return { ok: false as const, reason: "validation" as const };
    const visits = await sql<{
      id: string;
      customerId: string;
      visitTypeId: string;
      customerLocationId: string | null;
      customerContactId: string | null;
      salesOrderId: string | null;
    }>`SELECT id,"customerId","visitTypeId","customerLocationId","customerContactId","salesOrderId"
      FROM "serviceVisit" WHERE "companyId"=${companyId} AND id=${candidate.rows[0].visitId} AND status='Scheduled' FOR SHARE`.execute(
      trx
    );
    const visit = visits.rows[0];
    if (visits.rows.length !== 1 || !visit?.customerLocationId)
      return { ok: false as const, reason: "validation" as const };
    const bookings = await sql<{
      id: string;
    }>`SELECT id FROM "serviceVisitReservation" WHERE "companyId"=${companyId}
      AND "serviceVisitId"=${visit.id} AND integration='legacy-citas' AND "externalId"=${input.bookingId}::uuid
      AND status IN ('scheduled','dispatched') FOR UPDATE`.execute(trx);
    if (bookings.rows.length !== 1 || !bookings.rows[0])
      return { ok: false as const, reason: "conflict" as const };
    const companies =
      await sql`SELECT id FROM "serviceVisitLegacyCustomer" WHERE "companyId"=${companyId}
      AND "customerId"=${visit.customerId} LIMIT 2 FOR SHARE`.execute(trx);
    if (companies.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const appointment = await sql<{
      quoteId: string | null;
    }>`SELECT "quoteId" FROM "serviceVisitLegacyAppointment"
      WHERE "companyId"=${companyId} AND "externalId"=public.service_visit_legacy_appointment_id(${companyId},${visit.id}) FOR SHARE`.execute(
      trx
    );
    if (appointment.rows.length !== 1)
      return { ok: false as const, reason: "unreconciled" as const };
    const duplicate =
      await sql`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${companyId}
      AND "targetReservationId"=${bookings.rows[0].id} AND "requestType" IN ('reschedule','cancellation') AND status IN ('submitted','under_review','accepted')`.execute(
        trx
      );
    if (duplicate.rows.length)
      return { ok: false as const, reason: "conflict" as const };
    const externalId = crypto.randomUUID();
    const request = await sql<{ id: string }>`INSERT INTO "serviceVisitRequest"
      ("companyId","customerId","visitTypeId","requestType",source,"requesterType","requesterId","customerLocationId",
       "customerContactId","salesOrderId","quoteId",description,"targetReservationId","idempotencyKey","requestPayload","createdBy")
      VALUES (${companyId},${visit.customerId},${visit.visitTypeId},'cancellation','backoffice','backoffice',${legacyActorId},${visit.customerLocationId},
        ${visit.customerContactId},${visit.salesOrderId},${appointment.rows[0].quoteId},${input.reason},${bookings.rows[0].id},${input.idempotencyKey},${payload}::jsonb,${userId}) RETURNING id`.execute(
      trx
    );
    const requestId = request.rows[0].id,
      result = { id: externalId };
    await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId","requestId","externalRequestId","createdBy")
      VALUES (${companyId},${requestId},${externalId}::uuid,${userId})`.execute(
      trx
    );
    const command = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestCommand"
      ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
      VALUES (${companyId},${requestId},'employee',${userId},'office_cancellation_submit',${input.idempotencyKey},${payload}::jsonb,${JSON.stringify(result)}::jsonb,${userId}) RETURNING id`.execute(
      trx
    );
    const event = await sql<{
      id: string;
    }>`INSERT INTO "serviceVisitRequestEvent"
      ("companyId","requestId","commandId","eventType","toStatus",version,"createdBy")
      VALUES (${companyId},${requestId},${command.rows[0].id},'cancellation_requested','submitted',0,${userId}) RETURNING id`.execute(
      trx
    );
    await sql`INSERT INTO "serviceVisitRequestDelivery" ("companyId","eventId","recipientType","recipientId","createdBy")
      VALUES (${companyId},${event.rows[0].id},'internal','citas_operations',${userId})`.execute(
      trx
    );
    return { ok: true as const, ...result };
  });
}

export const officeRescheduleValidator = z.strictObject({
  bookingId: z.uuid().transform((value) => value.toLowerCase()),
  expectedBookingVersion: z.number().int().nonnegative(),
  requiredDate: z.iso.date(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  holdExpiresAt: z.iso.datetime({ offset: true }),
  timezone: z.string().min(1).max(100),
  resourceIds: z.array(z.uuid()).min(1).max(20),
  crewId: z.string().min(1).nullable(),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(8).max(200)
});

class Refused extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

/** Atomically create the office request and its tentative replacement. */
export async function requestOfficeReschedule(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = officeRescheduleValidator.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !ctx.can({ "service.visits": "Edit" }) ||
    !z.uuid().safeParse(ctx.actor.userId).success
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data,
    companyId = ctx.company.id,
    userId = ctx.actor.userId;
  const source = await Promise.resolve(
    legacy
      .from("backoffice_users")
      .select("id,auth_user_id,role,active,puede_autorizar", { count: "exact" })
      .eq("auth_user_id", userId)
      .limit(2)
      .abortSignal(AbortSignal.timeout(5_000))
  ).catch(() => null);
  if (!source || source.error || typeof source.count !== "number")
    return { ok: false as const, reason: "unavailable" as const };
  const actor = z
    .object({
      id: z.uuid(),
      auth_user_id: z.uuid(),
      role: z.enum(["admin", "executive"]),
      active: z.literal(true),
      puede_autorizar: z.boolean()
    })
    .safeParse(source.data?.[0]);
  if (
    source.count !== 1 ||
    source.data?.length !== 1 ||
    !actor.success ||
    actor.data.auth_user_id.toLowerCase() !== userId.toLowerCase()
  )
    return { ok: false as const, reason: "forbidden" as const };
  const legacyActorId = actor.data.id.toLowerCase();
  const authority = await getLegacyChangeAuthority(legacy);
  if (!authority.ok) return authority;
  const isHolder =
    authority.legacyBackofficeUserId === legacyActorId &&
    authority.authUserId === userId.toLowerCase();
  const requireApproval = !isHolder;
  const payload = JSON.stringify({ ...input, legacyActorId });
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const employee =
        await sql`SELECT e.id FROM employee e JOIN "userToCompany" u
        ON u."companyId"=e."companyId" AND u."userId"=e.id AND u.role='employee'
        WHERE e."companyId"=${companyId} AND e.id=${userId} AND e.active FOR SHARE OF e,u`.execute(
          trx
        );
      if (employee.rows.length !== 1)
        return { ok: false as const, reason: "forbidden" as const };
      const permission = await sql<{
        allowed: boolean;
      }>`SELECT util.access_level(${userId},NULL,${companyId},'service.visits') >= 'Edit'::"permissionLevel" AS allowed`.execute(
        trx
      );
      if (permission.rows[0]?.allowed !== true)
        return { ok: false as const, reason: "forbidden" as const };
      await lockOfficeRequestKeys(trx, [input.idempotencyKey]);
      const key = await inspectOfficeRequestKey(
        trx,
        companyId,
        "office_reschedule_submit",
        input.idempotencyKey
      );
      if (!key || key.historical)
        return { ok: false as const, reason: "unavailable" as const };
      if (key.competing)
        return { ok: false as const, reason: "conflict" as const };
      const prior = await sql<{
        matches: boolean;
        result: {
          id: string;
          visitId: string;
          bookingId: string;
          waits: boolean;
        };
      }>`SELECT
        ("actorId"=${userId} AND payload=${payload}::jsonb) AS matches,result FROM "serviceVisitRequestCommand"
        WHERE "companyId"=${companyId} AND "actorType"='employee' AND operation='office_reschedule_submit' AND "idempotencyKey"=${input.idempotencyKey}`.execute(
        trx
      );
      if (prior.rows.length)
        return prior.rows.length === 1 && prior.rows[0].matches
          ? { ok: true as const, ...prior.rows[0].result }
          : { ok: false as const, reason: "conflict" as const };
      const candidate = await sql<{
        visitId: string;
        visitTypeId: string;
      }>`SELECT v.id AS "visitId",v."visitTypeId"
        FROM "serviceVisitReservation" b JOIN "serviceVisit" v ON v.id=b."serviceVisitId" AND v."companyId"=b."companyId"
        WHERE b."companyId"=${companyId} AND b.integration='legacy-citas' AND b."externalId"=${input.bookingId}::uuid`.execute(
        trx
      );
      if (candidate.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
      const type =
        await sql`SELECT id FROM "serviceVisitType" WHERE "companyId"=${companyId} AND id=${candidate.rows[0].visitTypeId} AND active FOR SHARE`.execute(
          trx
        );
      if (type.rows.length !== 1)
        return { ok: false as const, reason: "validation" as const };
      const visits = await sql<{
        id: string;
        customerId: string;
        visitTypeId: string;
        customerLocationId: string | null;
        customerContactId: string | null;
        salesOrderId: string | null;
        destination: string | null;
      }>`SELECT id,"customerId","visitTypeId","customerLocationId","customerContactId","salesOrderId",destination
        FROM "serviceVisit" WHERE "companyId"=${companyId} AND id=${candidate.rows[0].visitId} AND status='Scheduled' FOR UPDATE`.execute(
        trx
      );
      const visit = visits.rows[0];
      if (
        !visit?.customerLocationId ||
        visit.visitTypeId !== candidate.rows[0].visitTypeId
      )
        return { ok: false as const, reason: "conflict" as const };
      if (visit.salesOrderId) {
        const order =
          await sql`SELECT id FROM "salesOrder" WHERE "companyId"=${companyId} AND id=${visit.salesOrderId} FOR UPDATE`.execute(
            trx
          );
        if (order.rows.length !== 1)
          return { ok: false as const, reason: "conflict" as const };
      }
      const bookings = await sql<{
        id: string;
      }>`SELECT id FROM "serviceVisitReservation" WHERE "companyId"=${companyId}
        AND "serviceVisitId"=${visit.id} AND integration='legacy-citas' AND "externalId"=${input.bookingId}::uuid
        AND status IN ('scheduled','dispatched') AND version=${input.expectedBookingVersion} FOR UPDATE`.execute(
        trx
      );
      if (bookings.rows.length !== 1)
        return { ok: false as const, reason: "conflict" as const };
      const companies =
        await sql`SELECT id FROM "serviceVisitLegacyCustomer" WHERE "companyId"=${companyId}
        AND "customerId"=${visit.customerId} LIMIT 2 FOR SHARE`.execute(trx);
      if (companies.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const appointment = await sql<{
        quoteId: string | null;
      }>`SELECT "quoteId" FROM "serviceVisitLegacyAppointment"
        WHERE "companyId"=${companyId} AND "externalId"=public.service_visit_legacy_appointment_id(${companyId},${visit.id}) FOR SHARE`.execute(
        trx
      );
      if (appointment.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const retained = await sql<{
        id: string;
        externalId: string;
      }>`SELECT a.id,r."externalId"::text FROM "serviceVisitReservationResource" a
        JOIN "serviceVisitResource" r ON r.id=a."resourceId" AND r."companyId"=a."companyId"
        WHERE a."companyId"=${companyId} AND a."reservationId"=${bookings.rows[0].id}
          AND (NOT a."isPrimary" OR r."resourceType" NOT IN ('person','crew','contractor')) AND a."blocksCapacity" ORDER BY a.id FOR SHARE OF a`.execute(
        trx
      );
      if (
        retained.rows.some(
          (row) =>
            !input.resourceIds
              .map((id) => id.toLowerCase())
              .includes(row.externalId.toLowerCase())
        )
      )
        return { ok: false as const, reason: "validation" as const };
      const duplicate =
        await sql`SELECT id FROM "serviceVisitRequest" WHERE "companyId"=${companyId}
        AND "targetReservationId"=${bookings.rows[0].id} AND "requestType" IN ('reschedule','cancellation') AND status IN ('submitted','under_review','accepted')`.execute(
          trx
        );
      if (duplicate.rows.length)
        return { ok: false as const, reason: "conflict" as const };
      const externalId = crypto.randomUUID();
      const inserted = await sql<{
        id: string;
      }>`INSERT INTO "serviceVisitRequest"
        ("companyId","customerId","visitTypeId","requestType",source,"requesterType","requesterId","customerLocationId",
         "customerContactId","salesOrderId","quoteId",description,"targetReservationId","idempotencyKey","requestPayload","createdBy")
        VALUES (${companyId},${visit.customerId},${visit.visitTypeId},'reschedule','backoffice','backoffice',${legacyActorId},${visit.customerLocationId},
          ${visit.customerContactId},${visit.salesOrderId},${appointment.rows[0].quoteId},${input.reason},${bookings.rows[0].id},${input.idempotencyKey},${payload}::jsonb,${userId}) RETURNING id`.execute(
        trx
      );
      const requestId = inserted.rows[0].id;
      await sql`INSERT INTO "serviceVisitLegacyRequest" ("companyId","requestId","externalRequestId","createdBy") VALUES (${companyId},${requestId},${externalId}::uuid,${userId})`.execute(
        trx
      );
      await sql`INSERT INTO "serviceVisitRequestWindow" ("companyId","requestId",rank,"startsAt","endsAt",timezone,"createdBy")
        VALUES (${companyId},${requestId},1,${input.startsAt}::timestamptz,${input.endsAt}::timestamptz,${input.timezone},${userId})`.execute(
        trx
      );
      const result = await rescheduleCustomerVisitRequest(
        ctx,
        {
          requestId,
          expectedVersion: 0,
          expectedBookingVersion: input.expectedBookingVersion,
          requiredDate: input.requiredDate,
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          holdExpiresAt: input.holdExpiresAt,
          timezone: input.timezone,
          resourceIds: input.resourceIds,
          crewId: input.crewId,
          orderId: visit.salesOrderId,
          quoteId: appointment.rows[0].quoteId,
          title: input.reason,
          instructions: null,
          destination: visit.destination,
          idempotencyKey: `office-reschedule:${externalId}`
        },
        { transaction: trx, requireApproval }
      );
      if (!result.ok) throw new Refused(result.reason);
      const rechecked = await sql<{
        externalId: string;
      }>`SELECT r."externalId"::text FROM "serviceVisitReservationResource" a
        JOIN "serviceVisitResource" r ON r.id=a."resourceId" AND r."companyId"=a."companyId"
        WHERE a."companyId"=${companyId} AND a."reservationId"=${bookings.rows[0].id}
          AND a.id IN (SELECT jsonb_array_elements_text(${JSON.stringify(retained.rows.map((row) => row.id))}::jsonb))`.execute(
        trx
      );
      if (
        rechecked.rows.length !== retained.rows.length ||
        rechecked.rows.some(
          (row) =>
            !input.resourceIds
              .map((id) => id.toLowerCase())
              .includes(row.externalId.toLowerCase())
        )
      )
        throw new Refused("conflict");
      const resolved = await sql<{
        visitId: string;
      }>`SELECT "resultVisitId" AS "visitId" FROM "serviceVisitRequest"
        WHERE "companyId"=${companyId} AND id=${requestId}`.execute(trx);
      if (!resolved.rows[0]?.visitId)
        throw new Error("VISIT_RESCHEDULE_RESULT_MISSING");
      const value = {
        id: externalId,
        visitId: resolved.rows[0].visitId,
        bookingId: result.bookingId,
        waits: result.waits
      };
      await sql`INSERT INTO "serviceVisitRequestCommand" ("companyId","requestId","actorType","actorId",operation,"idempotencyKey",payload,result,"createdBy")
        VALUES (${companyId},${requestId},'employee',${userId},'office_reschedule_submit',${input.idempotencyKey},${payload}::jsonb,${JSON.stringify(value)}::jsonb,${userId})`.execute(
        trx
      );
      return { ok: true as const, ...value };
    });
  } catch (error) {
    if (error instanceof Refused)
      return { ok: false as const, reason: error.reason };
    throw error;
  }
}

/** Only the hash is persisted. The bearer itself is returned once to the
 * issuing operation and must never be logged or put in an audit event. */
export function createTechnicianAccessToken() {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    hash: createHash("sha256").update(token, "utf8").digest("hex")
  };
}

/** Refuse malformed and noncanonical encodings before looking up a link. */
export function hashTechnicianAccessToken(value: unknown): string | null {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value))
    return null;
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length !== 32 || decoded.toString("base64url") !== value)
    return null;
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const sourceRow = z.object({
  id: z.uuid(),
  auth_user_id: z.uuid(),
  role: z.string(),
  active: z.boolean(),
  whatsapp: z.string().nullable().optional()
});

async function sourceUser(
  legacy: SupabaseClient,
  key: "id" | "auth_user_id",
  value: string
) {
  const result = await Promise.resolve(
    legacy
      .from("backoffice_users")
      .select("id,auth_user_id,role,active,whatsapp", { count: "exact" })
      .eq(key, value)
      .limit(2)
      .abortSignal(AbortSignal.timeout(5_000))
  ).catch(() => null);
  if (!result || result.error || typeof result.count !== "number")
    return { ok: false as const, reason: "unavailable" as const };
  const row = sourceRow.safeParse(result.data?.[0]);
  if (result.count !== 1 || result.data?.length !== 1 || !row.success)
    return { ok: false as const, reason: "forbidden" as const };
  return { ok: true as const, value: row.data };
}

/** The old issuer also requires a real Auth account with an email. */
async function sourceAuthUser(legacy: SupabaseClient, userId: string) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      legacy.auth.admin.getUserById(userId),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), 5_000);
      })
    ]);
    if (!result) return { ok: false as const, reason: "unavailable" as const };
    if (result.error)
      return {
        ok: false as const,
        reason:
          result.error.status === 404
            ? ("forbidden" as const)
            : ("unavailable" as const)
      };
    const user = result.data.user;
    const bannedUntil = user?.banned_until ? Date.parse(user.banned_until) : 0;
    if (
      !user ||
      user.id.toLowerCase() !== userId ||
      !user.email ||
      (user.banned_until &&
        (!Number.isFinite(bannedUntil) || bannedUntil > Date.now())) ||
      user.deleted_at
    )
      return { ok: false as const, reason: "forbidden" as const };
    return { ok: true as const };
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

type Technician = {
  id: string;
  employeeId: string;
  legacyBackofficeUserId: string;
  legacyAuthUserId: string;
  active: boolean;
};

function sameSourcePerson(
  a: z.infer<typeof sourceRow>,
  b: z.infer<typeof sourceRow>
) {
  return (
    a.id.toLowerCase() === b.id.toLowerCase() &&
    a.auth_user_id.toLowerCase() === b.auth_user_id.toLowerCase() &&
    a.role === b.role &&
    a.active === b.active &&
    a.whatsapp === b.whatsapp
  );
}

/** Internal and disabled by default. Caller supplies configured lifetime; no
 * link is sent or route registered. Source Users must be fenced at cutover. */
export async function issueTechnicianAccess(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown,
  policy: { enabled?: boolean; lifetimeSeconds?: number } = {}
) {
  if (
    policy.enabled !== true ||
    !Number.isSafeInteger(policy.lifetimeSeconds) ||
    !policy.lifetimeSeconds ||
    policy.lifetimeSeconds < 1 ||
    policy.lifetimeSeconds > 2147483647
  )
    return { ok: false as const, reason: "unavailable" as const };
  const input = z
    .strictObject({ identityId: z.string().min(1).max(200) })
    .safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.actor.userId !== ctx.auditUserId ||
    !z.uuid().safeParse(ctx.actor.userId).success ||
    !ctx.can({ "users.accounts": "Full" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const actorId = ctx.actor.userId.toLowerCase(),
    companyId = ctx.company.id;
  try {
    const candidate =
      await sql<Technician>`SELECT id,"employeeId","legacyBackofficeUserId"::text AS "legacyBackofficeUserId",
      "legacyAuthUserId"::text AS "legacyAuthUserId",active FROM "serviceVisitTechnicianIdentity"
      WHERE id=${input.data.identityId} AND "companyId"=${companyId} AND active`.execute(
        ctx.asSystem.pg
      );
    if (candidate.rows.length !== 1 || !candidate.rows[0])
      return { ok: false as const, reason: "forbidden" as const };
    const target = candidate.rows[0];
    const [admin, technician, byAuth, authUser] = await Promise.all([
      sourceUser(legacy, "auth_user_id", actorId),
      sourceUser(legacy, "id", target.legacyBackofficeUserId),
      sourceUser(legacy, "auth_user_id", target.legacyAuthUserId),
      sourceAuthUser(legacy, target.legacyAuthUserId)
    ]);
    if (!admin.ok) return admin;
    if (!technician.ok) return technician;
    if (!byAuth.ok) return byAuth;
    if (!authUser.ok) return authUser;
    const person = technician.value;
    if (
      !admin.value.active ||
      admin.value.role !== "admin" ||
      admin.value.auth_user_id.toLowerCase() !== actorId ||
      !sameSourcePerson(person, byAuth.value) ||
      !person.active ||
      person.role !== "tecnico" ||
      person.id.toLowerCase() !== target.legacyBackofficeUserId ||
      person.auth_user_id.toLowerCase() !== target.legacyAuthUserId ||
      !person.whatsapp ||
      !person.whatsapp.trim()
    )
      return { ok: false as const, reason: "forbidden" as const };
    const phone = person.whatsapp;
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      // Staff provisioning writes the user before the employee. Hold that
      // order while checking both active accounts and their memberships.
      const users = await sql<{ id: string }>`SELECT id FROM "user"
        WHERE id IN (${actorId},${target.employeeId}) AND active ORDER BY id FOR SHARE`.execute(
        trx
      );
      if (users.rows.length !== 2)
        return { ok: false as const, reason: "forbidden" as const };
      const staff = await sql<{
        id: string;
        active: boolean;
        role: string;
        systemType: string | null;
      }>`
        SELECT e.id,e.active,u.role::text,t."systemType"::text FROM employee e
        JOIN "userToCompany" u ON u."userId"=e.id AND u."companyId"=e."companyId"
        JOIN "employeeType" t ON t.id=e."employeeTypeId" AND t."companyId"=e."companyId"
        WHERE e."companyId"=${companyId} AND e.id IN (${actorId},${target.employeeId}) ORDER BY e.id FOR SHARE OF e,u,t`.execute(
        trx
      );
      const issuer = staff.rows.find((row) => row.id === actorId),
        employee = staff.rows.find((row) => row.id === target.employeeId);
      if (
        !issuer?.active ||
        issuer.role !== "employee" ||
        issuer.systemType !== "Admin" ||
        !employee?.active ||
        employee.role !== "employee"
      )
        return { ok: false as const, reason: "forbidden" as const };
      const permission = await sql<{
        allowed: boolean;
      }>`SELECT util.access_level(${actorId},NULL,${companyId},'users.accounts') >= 'Full'::"permissionLevel" AS allowed`.execute(
        trx
      );
      if (permission.rows[0]?.allowed !== true)
        return { ok: false as const, reason: "forbidden" as const };
      const identity =
        await sql<Technician>`SELECT id,"employeeId","legacyBackofficeUserId"::text AS "legacyBackofficeUserId",
        "legacyAuthUserId"::text AS "legacyAuthUserId",active FROM "serviceVisitTechnicianIdentity"
        WHERE id=${target.id} AND "companyId"=${companyId} FOR UPDATE`.execute(
          trx
        );
      const current = identity.rows[0];
      if (
        !current?.active ||
        current.employeeId !== target.employeeId ||
        current.legacyBackofficeUserId !== target.legacyBackofficeUserId ||
        current.legacyAuthUserId !== target.legacyAuthUserId
      )
        return { ok: false as const, reason: "forbidden" as const };
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt"=clock_timestamp(),"updatedBy"=${actorId}
        WHERE "companyId"=${companyId} AND "identityId"=${target.id} AND "consumedAt" IS NULL AND "revokedAt" IS NULL`.execute(
        trx
      );
      const secret = createTechnicianAccessToken();
      const inserted = await sql<{
        expiresAt: string;
      }>`INSERT INTO "serviceVisitTechnicianAccess"
        ("companyId","identityId","tokenHash","phoneSnapshot","expiresAt","createdBy")
        VALUES (${companyId},${target.id},${secret.hash},${phone},clock_timestamp()+(${policy.lifetimeSeconds} * interval '1 second'),${actorId})
        RETURNING "expiresAt"::text AS "expiresAt"`.execute(trx);
      if (inserted.rows.length !== 1)
        throw new Error("TECHNICIAN_ACCESS_INSERT_FAILED");
      return {
        ok: true as const,
        token: secret.token,
        phone,
        expiresAt: inserted.rows[0].expiresAt
      };
    });
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}

/** Check and consume only; never mint or return a GoTrue session here. */
export async function consumeTechnicianAccess(
  db: Kysely<KyselyDatabase>,
  legacy: SupabaseClient,
  token: unknown,
  options: { enabled?: boolean } = {}
) {
  if (options.enabled !== true)
    return { ok: false as const, reason: "unavailable" as const };
  const hash = hashTechnicianAccessToken(token);
  if (!hash) return { ok: false as const, reason: "unauthorized" as const };
  try {
    const found = await sql<
      Technician & {
        companyId: string;
        accessId: string;
        phoneSnapshot: string;
      }
    >`
      SELECT i.id,i."companyId",i."employeeId",i."legacyBackofficeUserId"::text AS "legacyBackofficeUserId",
        i."legacyAuthUserId"::text AS "legacyAuthUserId",i.active,a.id AS "accessId",a."phoneSnapshot"
      FROM "serviceVisitTechnicianAccess" a JOIN "serviceVisitTechnicianIdentity" i ON i.id=a."identityId" AND i."companyId"=a."companyId"
      WHERE a."tokenHash"=${hash} AND a."consumedAt" IS NULL AND a."revokedAt" IS NULL AND a."expiresAt">clock_timestamp() AND i.active`.execute(
      db
    );
    if (found.rows.length !== 1 || !found.rows[0])
      return { ok: false as const, reason: "unauthorized" as const };
    const target = found.rows[0];
    const [source, byAuth, authUser] = await Promise.all([
      sourceUser(legacy, "id", target.legacyBackofficeUserId),
      sourceUser(legacy, "auth_user_id", target.legacyAuthUserId),
      sourceAuthUser(legacy, target.legacyAuthUserId)
    ]);
    if (!source.ok)
      return {
        ok: false as const,
        reason:
          source.reason === "unavailable"
            ? ("unavailable" as const)
            : ("unauthorized" as const)
      };
    if (!byAuth.ok)
      return {
        ok: false as const,
        reason:
          byAuth.reason === "unavailable"
            ? ("unavailable" as const)
            : ("unauthorized" as const)
      };
    if (!authUser.ok)
      return {
        ok: false as const,
        reason:
          authUser.reason === "unavailable"
            ? ("unavailable" as const)
            : ("unauthorized" as const)
      };
    const person = source.value;
    if (
      !person.active ||
      !sameSourcePerson(person, byAuth.value) ||
      person.role !== "tecnico" ||
      person.id.toLowerCase() !== target.legacyBackofficeUserId ||
      person.auth_user_id.toLowerCase() !== target.legacyAuthUserId ||
      person.whatsapp !== target.phoneSnapshot
    )
      return { ok: false as const, reason: "unauthorized" as const };
    return await db.transaction().execute(async (trx) => {
      const user =
        await sql`SELECT id FROM "user" WHERE id=${target.employeeId} AND active FOR SHARE`.execute(
          trx
        );
      if (user.rows.length !== 1)
        return { ok: false as const, reason: "unauthorized" as const };
      const employee =
        await sql`SELECT e.id FROM employee e JOIN "userToCompany" u ON u."userId"=e.id AND u."companyId"=e."companyId"
        WHERE e.id=${target.employeeId} AND e."companyId"=${target.companyId} AND e.active AND u.role='employee' FOR SHARE OF e,u`.execute(
          trx
        );
      if (employee.rows.length !== 1)
        return { ok: false as const, reason: "unauthorized" as const };
      const identity =
        await sql<Technician>`SELECT id,"employeeId","legacyBackofficeUserId"::text AS "legacyBackofficeUserId",
        "legacyAuthUserId"::text AS "legacyAuthUserId",active FROM "serviceVisitTechnicianIdentity"
        WHERE id=${target.id} AND "companyId"=${target.companyId} FOR UPDATE`.execute(
          trx
        );
      const current = identity.rows[0];
      if (
        !current?.active ||
        current.employeeId !== target.employeeId ||
        current.legacyBackofficeUserId !== target.legacyBackofficeUserId ||
        current.legacyAuthUserId !== target.legacyAuthUserId
      )
        return { ok: false as const, reason: "unauthorized" as const };
      const consumed =
        await sql`UPDATE "serviceVisitTechnicianAccess" SET "consumedAt"=clock_timestamp(),"updatedBy"=${target.employeeId}
        WHERE id=${target.accessId} AND "companyId"=${target.companyId} AND "identityId"=${target.id} AND "tokenHash"=${hash}
          AND "phoneSnapshot"=${target.phoneSnapshot} AND "consumedAt" IS NULL AND "revokedAt" IS NULL AND "expiresAt">clock_timestamp() RETURNING id`.execute(
          trx
        );
      if (consumed.rows.length !== 1)
        return { ok: false as const, reason: "unauthorized" as const };
      return {
        ok: true as const,
        companyId: target.companyId,
        userId: target.employeeId
      };
    });
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}

const technicianIdentityInput = z.strictObject({
  legacyBackofficeUserId: z.uuid().transform((value) => value.toLowerCase()),
  employeeId: z.uuid().transform((value) => value.toLowerCase())
});
const sourceUserSchema = z.object({
  id: z.uuid(),
  auth_user_id: z.uuid().nullable(),
  role: z.string(),
  active: z.boolean()
});

/** Prepare an explicit binding; no credential or access link is issued.
 * Legacy state is rechecked again at use and cannot certify cutover here. */
export async function reconcileLegacyTechnicianIdentity(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const input = technicianIdentityInput.safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.auditUserId !== ctx.actor.userId ||
    !z.uuid().safeParse(ctx.actor.userId).success ||
    !ctx.can({ "users.accounts": "Full" }) ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const actorId = ctx.actor.userId.toLowerCase();
  const sources = await (async () =>
    Promise.all([
      legacy
        .from("backoffice_users")
        .select("id,auth_user_id,role,active")
        .eq("auth_user_id", actorId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000)),
      legacy
        .from("backoffice_users")
        .select("id,auth_user_id,role,active")
        .eq("id", input.data.legacyBackofficeUserId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000)),
      legacy
        .from("backoffice_users")
        .select("id,auth_user_id,role,active")
        .eq("auth_user_id", input.data.employeeId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000))
    ]))().catch(() => null);
  if (!sources) return { ok: false as const, reason: "unavailable" as const };
  const [actorSource, targetSource, targetByAuth] = sources;
  if (actorSource.error || targetSource.error || targetByAuth.error)
    return { ok: false as const, reason: "unavailable" as const };
  if (
    actorSource.data?.length !== 1 ||
    targetSource.data?.length !== 1 ||
    targetByAuth.data?.length !== 1
  )
    return { ok: false as const, reason: "forbidden" as const };
  const actor = sourceUserSchema.safeParse(actorSource.data?.[0]);
  const target = sourceUserSchema.safeParse(targetSource.data?.[0]);
  const targetAuth = sourceUserSchema.safeParse(targetByAuth.data?.[0]);
  if (
    !actor.success ||
    !target.success ||
    !targetAuth.success ||
    !actor.data.active ||
    actor.data.role !== "admin" ||
    actor.data.auth_user_id?.toLowerCase() !== actorId ||
    !target.data.active ||
    target.data.role !== "tecnico" ||
    target.data.id.toLowerCase() !== input.data.legacyBackofficeUserId ||
    target.data.auth_user_id?.toLowerCase() !== input.data.employeeId ||
    targetAuth.data.id.toLowerCase() !== input.data.legacyBackofficeUserId ||
    targetAuth.data.auth_user_id?.toLowerCase() !== input.data.employeeId ||
    !targetAuth.data.active ||
    targetAuth.data.role !== "tecnico"
  )
    return { ok: false as const, reason: "forbidden" as const };
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const staff = await sql<{
        id: string;
        active: boolean;
        role: string;
        systemType: string | null;
      }>`
      SELECT e.id, e.active, u.role::text AS role, t."systemType"::text AS "systemType"
      FROM employee e JOIN "userToCompany" u ON u."userId" = e.id AND u."companyId" = e."companyId"
      JOIN "employeeType" t ON t.id = e."employeeTypeId" AND t."companyId" = e."companyId"
      WHERE e."companyId" = ${ctx.company.id} AND e.id IN (${actorId}, ${input.data.employeeId})
      ORDER BY e.id FOR SHARE OF e, u, t`.execute(trx);
      const administrator = staff.rows.find((row) => row.id === actorId);
      const employee = staff.rows.find(
        (row) => row.id === input.data.employeeId
      );
      if (
        !administrator?.active ||
        administrator.role !== "employee" ||
        administrator.systemType !== "Admin" ||
        !employee?.active ||
        employee.role !== "employee"
      )
        return { ok: false as const, reason: "forbidden" as const };
      const permission = await sql<{ allowed: boolean }>`SELECT
      util.access_level(${actorId}, NULL, ${ctx.company.id}, 'users.accounts') >= 'Full'::"permissionLevel"
      AND util.access_level(${actorId}, NULL, ${ctx.company.id}, 'settings.integrations') >= 'Edit'::"permissionLevel" AS allowed`.execute(
        trx
      );
      if (permission.rows[0]?.allowed !== true)
        return { ok: false as const, reason: "forbidden" as const };
      const locks = [
        JSON.stringify([
          "technician-employee",
          ctx.company.id,
          input.data.employeeId
        ]),
        JSON.stringify([
          "technician-source",
          ctx.company.id,
          input.data.legacyBackofficeUserId
        ])
      ].sort();
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(key, 0))
      FROM jsonb_array_elements_text(${JSON.stringify(locks)}::jsonb) AS key ORDER BY key`.execute(
        trx
      );
      const existing = await sql<{
        id: string;
        employeeId: string;
        legacyBackofficeUserId: string;
        legacyAuthUserId: string;
      }>`
      SELECT id, "employeeId", "legacyBackofficeUserId"::text AS "legacyBackofficeUserId", "legacyAuthUserId"::text AS "legacyAuthUserId"
      FROM "serviceVisitTechnicianIdentity" WHERE "companyId" = ${ctx.company.id} AND active
        AND ("employeeId" = ${input.data.employeeId} OR "legacyBackofficeUserId" = ${input.data.legacyBackofficeUserId}::uuid
          OR "legacyAuthUserId" = ${input.data.employeeId}::uuid) FOR UPDATE`.execute(
        trx
      );
      if (existing.rows.length) {
        const match = existing.rows[0];
        if (
          existing.rows.length !== 1 ||
          !match ||
          match.employeeId !== input.data.employeeId ||
          match.legacyBackofficeUserId !== input.data.legacyBackofficeUserId ||
          match.legacyAuthUserId !== input.data.employeeId
        )
          return { ok: false as const, reason: "conflict" as const };
        return { ok: true as const, id: match.id, created: false as const };
      }
      const inserted = await sql<{
        id: string;
      }>`INSERT INTO "serviceVisitTechnicianIdentity"
      ("companyId", "employeeId", "legacyBackofficeUserId", "legacyAuthUserId", "createdBy")
      VALUES (${ctx.company.id}, ${input.data.employeeId}, ${input.data.legacyBackofficeUserId}::uuid, ${input.data.employeeId}::uuid, ${actorId}) RETURNING id`.execute(
        trx
      );
      const row = inserted.rows[0];
      if (!row || inserted.rows.length !== 1)
        throw new Error("TECHNICIAN_IDENTITY_INSERT_FAILED");
      return { ok: true as const, id: row.id, created: true as const };
    });
  } catch {
    // The transaction has rolled back. Never expose source data or SQL details.
    return { ok: false as const, reason: "unavailable" as const };
  }
}

const technicianRevokeInput = z.strictObject({
  identityId: z.string().min(1).max(200)
});
const legacyAdmin = z.object({
  id: z.uuid(),
  auth_user_id: z.uuid(),
  role: z.literal("admin"),
  active: z.literal(true)
});

/** Internal only. Revoke pending credentials and retire the binding atomically;
 * source role changes remain independent until Users and Citas are fenced. */
export async function deactivateLegacyTechnicianIdentity(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const input = technicianRevokeInput.safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    ctx.auditUserId !== ctx.actor.userId ||
    !z.uuid().safeParse(ctx.actor.userId).success ||
    !ctx.can({ "users.accounts": "Full" }) ||
    !ctx.can({ "settings.integrations": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const actorId = ctx.actor.userId.toLowerCase();
  let source;
  try {
    source = await legacy
      .from("backoffice_users")
      .select("id,auth_user_id,role,active")
      .eq("auth_user_id", actorId)
      .limit(2)
      .abortSignal(AbortSignal.timeout(5_000));
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
  if (source.error)
    return { ok: false as const, reason: "unavailable" as const };
  const admin = legacyAdmin.safeParse(source.data?.[0]);
  if (
    source.data?.length !== 1 ||
    !admin.success ||
    admin.data.auth_user_id.toLowerCase() !== actorId
  )
    return { ok: false as const, reason: "forbidden" as const };
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const actor = await sql<{ id: string }>`SELECT e.id FROM employee e
        JOIN "userToCompany" u ON u."userId"=e.id AND u."companyId"=e."companyId"
        JOIN "employeeType" t ON t.id=e."employeeTypeId" AND t."companyId"=e."companyId"
        WHERE e.id=${actorId} AND e."companyId"=${ctx.company.id} AND e.active AND u.role='employee' AND t."systemType"='Admin'
          AND util.access_level(${actorId},NULL,e."companyId",'users.accounts') >= 'Full'::"permissionLevel"
          AND util.access_level(${actorId},NULL,e."companyId",'settings.integrations') >= 'Edit'::"permissionLevel"
        FOR SHARE OF e,u,t`.execute(trx);
      if (actor.rows.length !== 1)
        return { ok: false as const, reason: "forbidden" as const };
      const identity = await sql<{
        active: boolean;
      }>`SELECT active FROM "serviceVisitTechnicianIdentity"
        WHERE id=${input.data.identityId} AND "companyId"=${ctx.company.id} FOR UPDATE`.execute(
        trx
      );
      if (identity.rows.length !== 1 || !identity.rows[0])
        return { ok: false as const, reason: "forbidden" as const };
      if (!identity.rows[0].active)
        return { ok: true as const, deactivated: false as const };
      await sql`UPDATE "serviceVisitTechnicianAccess" SET "revokedAt"=clock_timestamp(), "updatedBy"=${actorId}
        WHERE "identityId"=${input.data.identityId} AND "companyId"=${ctx.company.id}
          AND "consumedAt" IS NULL AND "revokedAt" IS NULL`.execute(trx);
      const changed =
        await sql`UPDATE "serviceVisitTechnicianIdentity" SET active=false, "updatedBy"=${actorId}
        WHERE id=${input.data.identityId} AND "companyId"=${ctx.company.id} AND active RETURNING id`.execute(
          trx
        );
      if (changed.rows.length !== 1)
        throw new Error("TECHNICIAN_IDENTITY_DEACTIVATION_FAILED");
      return { ok: true as const, deactivated: true as const };
    });
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}

/** Bound the bytes as they arrive, even without a Content-Length header. */
export async function readBoundedVisitBody(
  request: Request
): Promise<{ tooLarge: boolean; body: unknown }> {
  const maximum = 2_000_000;
  if (Number(request.headers.get("content-length") ?? 0) > maximum)
    return { tooLarge: true, body: null };
  const reader = request.body?.getReader();
  if (!reader) return { tooLarge: false, body: null };
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    received += chunk.value.byteLength;
    if (received > maximum) {
      await reader.cancel().catch(() => undefined);
      return { tooLarge: true, body: null };
    }
    chunks.push(chunk.value);
  }
  try {
    return {
      tooLarge: false,
      body: JSON.parse(Buffer.concat(chunks, received).toString("utf8"))
    };
  } catch {
    return { tooLarge: false, body: null };
  }
}

export async function legacyChangeAuthorizer(
  ctx: Parameters<typeof checkLegacyChangeAuthorizer>[0]
) {
  try {
    return await checkLegacyChangeAuthorizer(ctx, getLegacyVisitClient());
  } catch {
    return { ok: false as const, reason: "unavailable" as const };
  }
}
