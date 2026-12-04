// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// The operations of the service module: customer assets and service jobs.
// The building blocks they run are in `service.service.ts`.

import { postServiceJobInput } from "@carbon/api/postings";
import { CarbonError, defineServiceFn } from "@carbon/api/service-fn.server";
import { paged, payload, run, unwrap } from "@carbon/api/service-tools.server";
import { getCompanyTimeZone, type Json } from "@carbon/database";
import { holdsGate } from "@carbon/database/access";
import { getLogger } from "@carbon/logger";
import { NotificationEvent } from "@carbon/notifications";
import {
  datetime,
  isServiceJobLocked,
  isUniqueViolation,
  round,
  suggestCoverage
} from "@carbon/utils";
import {
  canApproveRequest,
  isApprovalRequired
} from "@tanmax/plataforma/approvals.server";
import { sql } from "kysely";
import { z } from "zod";
import { decodeCursor, encodeCursor } from "~/utils/cursor";
import { getLegacyVisitClient } from "~/utils/legacy-visits-client.server";
import * as inventoryPostings from "../inventory/inventory.service";
import {
  invokePosting,
  refuseKeyWithout,
  refuseUnlessOwned
} from "../shared/shared.service";
import {
  customerAssetPatchValidator,
  customerAssetValidator,
  SERVICE_JOB_STATUS_TRANSITIONS,
  serviceJobAssignmentMoveValidator,
  serviceJobAssignmentValidator,
  serviceJobDayHoursValidator,
  serviceJobEstimateLineValidator,
  serviceJobEstimateResponseValidator,
  serviceJobEstimateSendValidator,
  serviceJobItemValidator,
  serviceJobStatusValidator,
  serviceJobTimeValidator,
  serviceJobUpdateValidator,
  serviceJobValidator,
  warrantyStatuses
} from "./service.models";
import { renderServiceJobEstimatePdf } from "./service.pdf";
import * as service from "./service.service";
import { resolveVisitLocation } from "./service.visit-location";
import {
  acceptCustomerVisitRequestValidator,
  approveCustomerCancellationValidator,
  legacyCustomerVisitChangeValidator,
  legacyExternalCustomerVisitRequestValidator,
  rescheduleCustomerVisitRequestValidator,
  customerVisitRequestDecisionValidator,
  resolveCustomerVisitRequestSiteValidator,
  crewValidator,
  serviceVisitValidator,
  slotFor,
  visitPieceValidator,
  visitRescheduleValidator,
  visitStatuses,
  visitTypeValidator,
  waitsForInstallation
} from "./service.visits";

const logger = getLogger("erp", "service");

/** A child row of a job: the job and the row's id. */
const childRowInput = z.object({
  serviceJobId: z.string().min(1),
  id: z.string().min(1)
});

// --- Customer assets -------------------------------------------------------------

/**
 * Get customer assets
 *
 * @remarks
 * The installed base: one row per shipped or registered serial. The warranty
 * status is read on the company's today.
 *
 * @param search - Part of the serial number.
 *
 * @mcp read
 */
export const getCustomerAssets = defineServiceFn({
  input: z.looseObject({
    limit: z
      .number()
      .int()
      .describe("Rows per page. Left out, the read is not paged.")
      .optional(),
    offset: z.number().int().default(0),
    search: z.string().nullable().optional(),
    customerId: z.string().nullable().optional(),
    itemId: z.string().nullable().optional(),
    warrantyStatus: z.enum(warrantyStatuses).nullable().optional()
  }),
  permission: { "service.customerAssets": "View" },
  async run(ctx, input) {
    const timeZone = await getCompanyTimeZone(
      ctx.asCaller.supabase,
      ctx.company.id
    );
    return paged(
      ctx,
      await service.getCustomerAssets(
        ctx.asCaller.supabase,
        ctx.company.id,
        payload(ctx, {
          ...input,
          search: input.search ?? null,
          warrantyStatus: input.warrantyStatus ?? null,
          today: datetime.today(timeZone).toString()
        }).build() as never
      )
    );
  }
});

/**
 * Get customer asset
 *
 * @mcp read
 */
export const getCustomerAsset = defineServiceFn({
  input: z.object({ id: z.string() }),
  permission: { "service.customerAssets": "View" },
  async run(ctx, { id }) {
    return unwrap(
      ctx,
      await service.getCustomerAsset(ctx.asCaller.supabase, id, ctx.company.id)
    );
  }
});

/**
 * Register a customer asset for a unit sold before Carbon.
 *
 * @remarks
 * A Consumed `trackedEntity` for the typed serial and the customer asset
 * (source Manual), in one transaction. A serial Carbon already tracks for the
 * item, or an item that is not serialized, is a `rule` error.
 *
 * @mcp
 */
export const registerCustomerAsset = defineServiceFn({
  input: customerAssetValidator,
  permission: { "service.customerAssets": "Create" },

  async run(ctx, input) {
    const refused =
      (await refuseUnlessOwned(ctx, "customer", { id: input.customerId })) ??
      (input.customerLocationId
        ? await refuseUnlessOwned(ctx, "customerLocation", {
            id: input.customerLocationId,
            customerId: input.customerId
          })
        : null);
    if (refused) return refused;

    try {
      return await service.registerCustomerAsset(ctx.asSystem.pg, {
        ...input,
        companyId: ctx.company.id,
        userId: ctx.auditUserId
      });
    } catch (err) {
      return err instanceof service.CustomerAssetError
        ? ctx.error("rule", err.message, err)
        : ctx.error("internal", "Failed to register the customer asset", err);
    }
  }
});

/**
 * Save the fields a service manager edits on a customer asset.
 *
 * @remarks
 * The site, the two warranty end dates and the notes. A field left out keeps
 * its value; null clears the site or a date.
 *
 * @mcp
 */
export const updateCustomerAsset = defineServiceFn({
  input: customerAssetPatchValidator,
  permission: { "service.customerAssets": "Edit" },

  async run(ctx, input) {
    if (input.customerLocationId) {
      const asset = await service.companyCustomerAsset(ctx, input.id);
      if (asset instanceof Error) return asset;
      const refused = await refuseUnlessOwned(ctx, "customerLocation", {
        id: input.customerLocationId,
        customerId: asset.customerId
      });
      if (refused) return refused;
    }

    const update = await service.upsertCustomerAsset(ctx.asCaller.supabase, {
      ...input,
      companyId: ctx.company.id,
      updatedBy: ctx.auditUserId
    });
    if (update.error) {
      return ctx.error("internal", "Failed to update the asset", update.error);
    }
    return { id: input.id };
  }
});

/** Save a customer asset's notes. */
export const updateCustomerAssetNotes = defineServiceFn({
  input: z.object({ id: z.string(), notes: z.custom<Json>() }),
  permission: { "service.customerAssets": "Edit" },

  async run(ctx, { id, notes }) {
    const update = await service.updateCustomerAssetNotes(
      ctx.asCaller.supabase,
      { id, notes, companyId: ctx.company.id, updatedBy: ctx.auditUserId }
    );
    if (update.error) return ctx.error("rule", update.error.message);
    return { id };
  }
});

// --- Service jobs: reads -----------------------------------------------------

/**
 * Get service jobs
 *
 * @mcp read
 */
export const getServiceJobs = defineServiceFn({
  input: z.looseObject({
    limit: z
      .number()
      .int()
      .describe("Rows per page. Left out, the read is not paged.")
      .optional(),
    offset: z.number().int().default(0),
    search: z.string().nullable().optional()
  }),
  permission: { "service.jobs": "View" },
  async run(ctx, input) {
    return paged(
      ctx,
      await service.getServiceJobs(
        ctx.asCaller.supabase,
        ctx.company.id,
        payload(ctx, {
          ...input,
          search: input.search ?? null
        }).build() as never
      )
    );
  }
});

/**
 * Get service job
 *
 * @mcp read
 */
export const getServiceJob = defineServiceFn({
  input: z.object({ jobId: z.string() }),
  permission: { "service.jobs": "View" },
  async run(ctx, { jobId }) {
    return unwrap(
      ctx,
      await service.getServiceJob(ctx.asCaller.supabase, jobId)
    );
  }
});

/**
 * Get service job time entries
 *
 * @mcp read
 */
export const getServiceJobTime = defineServiceFn({
  input: z.object({ jobId: z.string() }),
  permission: { "service.jobs": "View" },
  async run(ctx, { jobId }) {
    return unwrap(
      ctx,
      await service.getServiceJobTime(ctx.asCaller.supabase, jobId)
    );
  }
});

/**
 * Get service job parts and charges
 *
 * @mcp read
 */
export const getServiceJobItems = defineServiceFn({
  input: z.object({ jobId: z.string() }),
  permission: { "service.jobs": "View" },
  async run(ctx, { jobId }) {
    return unwrap(
      ctx,
      await service.getServiceJobItems(ctx.asCaller.supabase, jobId)
    );
  }
});

/**
 * Get service job estimate lines
 *
 * @mcp read
 */
export const getServiceJobEstimateLines = defineServiceFn({
  input: z.object({ jobId: z.string() }),
  permission: { "service.jobs": "View" },
  async run(ctx, { jobId }) {
    return unwrap(
      ctx,
      await service.getServiceJobEstimateLines(ctx.asCaller.supabase, jobId)
    );
  }
});

/**
 * Get service job assignments in a date range
 *
 * @remarks
 * The technicians scheduled from `startDate` to `endDate` (inclusive), with
 * each job's number, status and customer.
 *
 * @param startDate - The first day, `YYYY-MM-DD`.
 * @param endDate - The last day, `YYYY-MM-DD`.
 * @param locationId - Only the jobs of this location.
 *
 * @mcp read
 */
export const getServiceJobAssignmentsRange = defineServiceFn({
  input: z.object({
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    locationId: z.string().nullish()
  }),
  permission: { "service.schedule": "View" },
  async run(ctx, input) {
    return unwrap(
      ctx,
      await service.getServiceJobAssignmentsRange(
        ctx.asCaller.supabase,
        ctx.company.id,
        input
      )
    );
  }
});

/**
 * Get the service backlog
 *
 * @remarks
 * A location's open jobs that no technician is assigned to.
 *
 * @mcp read
 */
export const getServiceBacklog = defineServiceFn({
  input: z.object({ locationId: z.string() }),
  permission: { "service.schedule": "View" },
  async run(ctx, { locationId }) {
    return unwrap(
      ctx,
      await service.getServiceBacklog(
        ctx.asCaller.supabase,
        ctx.company.id,
        locationId
      )
    );
  }
});

/**
 * Get the service jobs of a customer asset
 *
 * @mcp read
 */
export const getServiceJobsByAsset = defineServiceFn({
  input: z.object({ customerAssetId: z.string() }),
  permission: { "service.jobs": "View" },
  async run(ctx, { customerAssetId }) {
    return unwrap(
      ctx,
      await service.getServiceJobsByAsset(
        ctx.asCaller.supabase,
        customerAssetId
      )
    );
  }
});

// --- Service jobs: the header ------------------------------------------------

/**
 * Create a service job.
 *
 * @remarks
 * Takes the next job number. The customer, location, contact, customer
 * location and assignee must be the company's; a contact or a
 * customer location must be the customer's, and so must the asset. A job on
 * an asset takes the asset's item and serial, and, when no coverage is
 * given, Warranty while the asset's labor or parts warranty runs today, else
 * Billable.
 *
 * @mcp
 */
export const createServiceJob = defineServiceFn({
  input: serviceJobValidator,
  permission: { "service.jobs": "Create" },

  async run(ctx, input) {
    const customerId = input.customerId;
    const refused =
      (await refuseUnlessOwned(ctx, "customer", { id: customerId })) ??
      (await refuseUnlessOwned(ctx, "location", { id: input.locationId })) ??
      (input.customerLocationId
        ? await refuseUnlessOwned(ctx, "customerLocation", {
            id: input.customerLocationId,
            customerId
          })
        : null) ??
      (input.customerContactId
        ? await refuseUnlessOwned(ctx, "customerContact", {
            id: input.customerContactId,
            customerId
          })
        : null) ??
      (input.assignee
        ? await service.refuseUnlessEmployee(ctx, input.assignee)
        : null);
    if (refused) return refused;

    let asset: Awaited<ReturnType<typeof service.companyCustomerAsset>> | null =
      null;
    if (input.customerAssetId) {
      asset = await service.companyCustomerAsset(ctx, input.customerAssetId);
      if (asset instanceof CarbonError) return asset;
      if (asset.customerId !== customerId) {
        return ctx.error("rule", "The asset belongs to another customer");
      }
    }

    let coverage = input.coverage;
    if (!coverage) {
      coverage = asset
        ? suggestCoverage(
            asset,
            datetime
              .today(
                await getCompanyTimeZone(ctx.asSystem.supabase, ctx.company.id)
              )
              .toString()
          )
        : "Billable";
    }

    const insert = await service.insertServiceJob(ctx.asCaller.supabase, {
      customerId,
      customerLocationId: input.customerLocationId,
      customerContactId: input.customerContactId,
      customerAssetId: asset?.id ?? null,
      itemId: asset?.itemId ?? null,
      trackedEntityId: asset?.trackedEntityId ?? null,
      locationId: input.locationId,
      workSite: input.workSite,
      coverage,
      billingMethod: input.billingMethod,
      priority: input.priority,
      assignee: input.assignee,
      dueDate: input.dueDate,
      problem: service.problemDocument(input.problem),
      companyId: ctx.company.id,
      createdBy: ctx.auditUserId
    });
    if (insert.error || !insert.data) {
      return ctx.error(
        "internal",
        "Failed to create the service job",
        insert.error
      );
    }
    return insert.data;
  }
});

/**
 * Set one header field on one or more service jobs.
 *
 * @remarks
 * Refused when any of the jobs is Completed, Invoiced or Cancelled. An empty
 * value clears the field, except the customer, location, work site, billing
 * method and priority. Ids must be the company's; an asset also sets the
 * job's item and serial. A customer location, contact or asset must be the
 * job's customer's; a job from a return or on an asset keeps its customer,
 * and a job with issued parts keeps its location. `findings` and
 * `resolution` take the editor's document as JSON; `repairable` takes `true`
 * or `false`. `laborBillRate` (per hour) also sets the price of the job's
 * Labor estimate lines, and is refused once the estimate is Sent or
 * Accepted; `fixedPrice` is refused unless the job is Fixed Price. The
 * status and the coverage are not set here.
 *
 * @mcp
 */
export const updateServiceJob = defineServiceFn({
  input: serviceJobUpdateValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { ids, field, value }) {
    const jobs = await ctx.asCaller.supabase
      .from("serviceJob")
      .select(
        "id, status, customerId, salesReturnOrderLineId, customerAssetId, estimateStatus, billingMethod"
      )
      .in("id", ids)
      .eq("companyId", ctx.company.id);
    if (jobs.error) {
      return ctx.error(
        "internal",
        "Failed to load the service jobs",
        jobs.error
      );
    }
    if (jobs.data.length !== new Set(ids).size) {
      return ctx.error("notFound", "Service job not found");
    }
    if (jobs.data.some((job) => isServiceJobLocked(job.status))) {
      return ctx.error("rule", service.SERVICE_JOB_LOCKED);
    }

    const refused = await service.serviceJobFieldRefusal(
      ctx,
      jobs.data,
      field,
      value
    );
    if (refused) return refused;

    const values = await service.serviceJobFieldValues(ctx, field, value);
    if (values instanceof CarbonError) return values;

    if (field === "laborBillRate") {
      try {
        await service.updateServiceJobLaborBillRate(ctx.asSystem.pg, {
          ids,
          companyId: ctx.company.id,
          updatedBy: ctx.auditUserId,
          laborBillRate: values.laborBillRate ?? null
        });
      } catch (err) {
        return ctx.error("internal", "Failed to update the bill rate", err);
      }
      return { ids };
    }

    const update = await service.updateServiceJob(ctx.asCaller.supabase, {
      ids,
      companyId: ctx.company.id,
      updatedBy: ctx.auditUserId,
      values
    });
    if (update.error) {
      return ctx.error(
        "internal",
        "Failed to update the service job",
        update.error
      );
    }
    return { ids };
  }
});

/**
 * Start, hold, resume or cancel a service job.
 *
 * @remarks
 * Start moves an Open job to In Progress. Hold moves an Open or In Progress
 * job to On Hold, and Resume moves it back to In Progress. Cancel closes any
 * job that is not Completed, Invoiced or Cancelled, and only while it has no
 * time entries and no parts issued. Complete, Reopen and a coverage change
 * post journals and are not done here.
 *
 * @mcp
 */
export const setServiceJobStatus = defineServiceFn({
  input: serviceJobStatusValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { jobId, action }) {
    const job = await service.editableServiceJob(ctx, jobId);
    if (job instanceof CarbonError) return job;

    const transition = SERVICE_JOB_STATUS_TRANSITIONS[action];
    if (!transition.from.includes(job.status)) {
      return ctx.error("rule", `A job that is ${job.status} cannot ${action}`);
    }

    if (action === "Cancel") {
      const [time, parts] = await Promise.all([
        ctx.asCaller.supabase
          .from("serviceJobTime")
          .select("id", { count: "exact", head: true })
          .eq("serviceJobId", jobId)
          .eq("companyId", ctx.company.id),
        ctx.asCaller.supabase
          .from("serviceJobItem")
          .select("id", { count: "exact", head: true })
          .eq("serviceJobId", jobId)
          .eq("companyId", ctx.company.id)
          .eq("lineType", "Part")
      ]);
      if (time.error || parts.error) {
        return ctx.error(
          "internal",
          "Failed to load the job's time and parts",
          time.error ?? parts.error
        );
      }
      if ((time.count ?? 0) > 0 || (parts.count ?? 0) > 0) {
        return ctx.error(
          "rule",
          "A job with time entries or issued parts cannot be cancelled. Remove them first."
        );
      }
    }

    const update = await ctx.asCaller.supabase
      .from("serviceJob")
      .update({
        status: transition.to,
        updatedBy: ctx.auditUserId,
        updatedAt: datetime.timestamp()
      })
      .eq("id", jobId)
      .eq("companyId", ctx.company.id)
      .eq("status", job.status)
      .select("id");
    if (update.error) {
      return ctx.error(
        "internal",
        "Failed to update the job status",
        update.error
      );
    }
    if (update.data.length === 0) {
      return ctx.error("conflict", "The job's status changed. Reload it.");
    }
    return { id: jobId, status: transition.to };
  }
});

// --- Service jobs: postings --------------------------------------------------

const [completeInput, reopenInput, setCoverageInput] =
  postServiceJobInput.options;

/**
 * Complete a service job.
 *
 * @remarks
 * Runs `post-service-job`. Time posts as it is logged; Complete first posts
 * any time cost not yet posted (Dr the coverage account, Cost of Service or
 * Warranty Expense / Cr Labor Absorption at hours × the entry's cost rate)
 * and is refused if that fails. Refused when the job is not Open, In
 * Progress or On Hold, or has a clock running. A job from an RMA line
 * updates the RMA's status.
 *
 * @mcp
 */
export const completeServiceJob = defineServiceFn({
  input: completeInput.omit({ action: true }),
  permission: service.postServiceJobPermission,

  async run(ctx, input) {
    return run(ctx, "post-service-job", () =>
      service.postServiceJob(ctx, { action: "complete", ...input })
    );
  }
});

/**
 * Reopen a Completed service job.
 *
 * @remarks
 * Runs `post-service-job`: moves the job back to In Progress. It posts no
 * journal: the time cost stays posted. An Invoiced job cannot reopen, nor
 * can a job whose RMA unit was shipped back, scrapped or replaced.
 *
 * @mcp
 */
export const reopenServiceJob = defineServiceFn({
  input: reopenInput.omit({ action: true }),
  permission: service.postServiceJobPermission,

  async run(ctx, input) {
    return run(ctx, "post-service-job", () =>
      service.postServiceJob(ctx, { action: "reopen", ...input })
    );
  }
});

/**
 * Change a service job's coverage: Billable, Warranty or Contract.
 *
 * @remarks
 * Runs `post-service-job`: the cost of the parts already issued moves from
 * the old coverage account to the new one in one journal, and the posted
 * time cost moves in a second. Refused once the job is Completed, Invoiced
 * or Cancelled.
 *
 * @mcp
 */
export const setServiceJobCoverage = defineServiceFn({
  input: setCoverageInput.omit({ action: true }),
  permission: service.postServiceJobPermission,

  async run(ctx, input) {
    return run(ctx, "post-service-job", () =>
      service.postServiceJob(ctx, { action: "set-coverage", ...input })
    );
  }
});

/**
 * Draft the invoice of a Completed Billable service job.
 *
 * @remarks
 * Runs `create-service-invoice`: one Draft sales invoice. A Time and
 * Materials job bills its billable hours on one Labor line at the job's bill
 * rate (refused while the job has none), then each billable part and charge;
 * a Fixed Price job bills one plain line, with no item, at the fixed price.
 * `fixedPrice` sets the price of a Fixed Price job that has none, in the
 * same transaction; it is refused on any other job. Every line names the job, so
 * posting the invoice writes revenue only: the parts already left stock. The
 * job moves to Invoiced. Refused unless the job is Completed and Billable.
 * Returns the invoice.
 *
 * @mcp
 */
export const createServiceInvoice = defineServiceFn({
  input: service.createServiceInvoiceInput,
  permission: service.createServiceInvoicePermission,

  async run(ctx, input) {
    return run(ctx, "create-service-invoice", () =>
      service.createServiceInvoice(ctx, input)
    );
  }
});

// --- Service jobs: the estimate ----------------------------------------------

/**
 * Add or save a line of a service job's estimate.
 *
 * @remarks
 * With no `itemId` it is a Labor line: its quantity is hours and its unit
 * price is the job's bill rate (refused while the job has none). Otherwise a
 * part or a charge at `unitPrice`; the item must be the company's. Refused
 * when the job is Completed, Invoiced or Cancelled, and while the estimate is
 * Sent or Accepted.
 *
 * @mcp
 */
export const upsertServiceJobEstimateLine = defineServiceFn({
  input: serviceJobEstimateLineValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { id, ...line }) {
    const job = await service.editableServiceJob(ctx, line.serviceJobId);
    if (job instanceof CarbonError) return job;
    if (job.estimateStatus === "Sent" || job.estimateStatus === "Accepted") {
      return ctx.error(
        "rule",
        `The estimate is ${job.estimateStatus}. Its lines cannot change.`
      );
    }
    let unitPrice: number;
    if (line.itemId) {
      const refused = await refuseUnlessOwned(ctx, "item", {
        id: line.itemId
      });
      if (refused) return refused;
      if (line.unitPrice === undefined) {
        return ctx.error("validation", "Unit price is required");
      }
      unitPrice = line.unitPrice;
    } else {
      if (job.laborBillRate === null) {
        return ctx.error("rule", "Set the job's bill rate first.");
      }
      unitPrice = job.laborBillRate;
    }

    const values = { ...line, unitPrice };
    const upsert = await service.upsertServiceJobEstimateLine(
      ctx.asCaller.supabase,
      id
        ? {
            ...values,
            id,
            companyId: ctx.company.id,
            updatedBy: ctx.auditUserId
          }
        : { ...values, companyId: ctx.company.id, createdBy: ctx.auditUserId }
    );
    return unwrap(ctx, upsert);
  }
});

/**
 * Remove a line from a service job's estimate.
 *
 * @remarks
 * Refused when the job is Completed, Invoiced or Cancelled, and while the
 * estimate is Sent or Accepted.
 *
 * @mcp destructive
 */
export const deleteServiceJobEstimateLine = defineServiceFn({
  input: childRowInput,
  permission: { "service.jobs": "Full" },

  async run(ctx, { serviceJobId, id }) {
    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;
    if (job.estimateStatus === "Sent" || job.estimateStatus === "Accepted") {
      return ctx.error(
        "rule",
        `The estimate is ${job.estimateStatus}. Its lines cannot change.`
      );
    }
    return unwrap(
      ctx,
      await service.deleteServiceJobEstimateLine(ctx.asCaller.supabase, {
        id,
        serviceJobId,
        companyId: ctx.company.id
      })
    );
  }
});

/**
 * Send a service job's estimate to the customer.
 *
 * @remarks
 * Only a Billable job has an estimate, and it needs at least one line. Marks
 * the estimate Sent now and the job Awaiting Approval. Refused when the job is
 * Completed, Invoiced or Cancelled, or the estimate is already Accepted. The
 * estimate PDF is filed in the job's files first; when it cannot be made,
 * nothing changes. With `notification` Email the PDF is then emailed to
 * `customerContact` (and `cc`); when that fails the estimate is still Sent and
 * `warning` says so. `locale` formats the PDF.
 *
 * @param customerContact - The customer contact to email; required with Email
 * @mcp
 */
export const sendServiceJobEstimate = defineServiceFn({
  input: serviceJobEstimateSendValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { jobId, notification, customerContact, cc, locale }) {
    if (notification === "Email" && !customerContact) {
      return ctx.error("validation", "Customer contact is required for email");
    }
    const job = await service.editableServiceJob(ctx, jobId);
    if (job instanceof CarbonError) return job;
    if (job.coverage !== "Billable") {
      return ctx.error("rule", "Only a Billable job has an estimate");
    }
    if (job.estimateStatus === "Accepted") {
      return ctx.error("rule", "The estimate was already accepted");
    }

    const lines = await ctx.asCaller.supabase
      .from("serviceJobEstimateLine")
      .select("id", { count: "exact", head: true })
      .eq("serviceJobId", jobId)
      .eq("companyId", ctx.company.id);
    if (lines.error) {
      return ctx.error("internal", "Failed to load the estimate", lines.error);
    }
    if (!lines.count) {
      return ctx.error("rule", "Add a line to the estimate before sending it");
    }

    // The PDF is filed on the job before anything changes, as a quote's is on
    // Finalize: a send that cannot produce its estimate changes nothing.
    const rendered = await renderServiceJobEstimatePdf(ctx.asCaller.supabase, {
      id: jobId,
      companyId: ctx.company.id,
      companyGroupId: ctx.company.groupId,
      locale
    }).catch((err: unknown) => {
      logger.error("Failed to render the service job estimate", {
        companyId: ctx.company.id,
        serviceJobId: jobId,
        error: err
      });
      return null;
    });
    if (!rendered) {
      return ctx.error("internal", "Failed to generate the estimate PDF");
    }
    const filed = await service.fileServiceJobEstimatePdf(ctx, {
      jobId,
      serviceJobId: rendered.estimate.serviceJobId,
      pdf: rendered.pdf
    });
    if (filed instanceof CarbonError) return filed;

    const now = datetime.timestamp();
    const update = await ctx.asCaller.supabase
      .from("serviceJob")
      .update({
        estimateStatus: "Sent",
        estimateSentAt: now,
        estimateRespondedAt: null,
        estimateRespondedBy: null,
        status: "Awaiting Approval",
        updatedBy: ctx.auditUserId,
        updatedAt: now
      })
      .eq("id", jobId)
      .eq("companyId", ctx.company.id)
      .eq("status", job.status)
      .select("id");
    if (update.error) {
      return ctx.error("internal", "Failed to send the estimate", update.error);
    }
    if (update.data.length === 0) {
      return ctx.error("conflict", "The job's status changed. Reload it.");
    }

    if (notification !== "Email" || !customerContact) {
      return { id: jobId, warning: null };
    }
    // The estimate is Sent either way; a failed email is reported, not undone.
    try {
      await service.emailServiceJobEstimate(ctx, {
        serviceJobId: rendered.estimate.serviceJobId,
        customerContactId: customerContact,
        cc,
        companyName: rendered.companyName,
        total: rendered.estimate.total,
        itemName: rendered.estimate.itemName,
        serial: rendered.estimate.serial,
        pdf: rendered.pdf,
        fileName: filed.fileName
      });
      return { id: jobId, warning: null };
    } catch (err) {
      logger.error("Failed to email the service job estimate", {
        companyId: ctx.company.id,
        serviceJobId: jobId,
        error: err
      });
      return {
        id: jobId,
        warning: "The estimate is marked Sent, but the email failed"
      };
    }
  }
});

/**
 * Reopen a service job's estimate, as a quote is reopened to Draft.
 *
 * @remarks
 * For an estimate that is Sent, Accepted or Declined, on a job that is not
 * Completed, Invoiced or Cancelled. The estimate goes back to Draft, so its
 * lines and the job's bill rate can change and it can be sent again; the
 * customer's answer is cleared. A job Awaiting Approval goes back to Open,
 * and a Declined estimate's "not repairable" is undone. Each send files its
 * own PDF, so the earlier ones stay in the job's files.
 *
 * @mcp
 */
export const reopenServiceJobEstimate = defineServiceFn({
  input: z.object({ jobId: z.string().min(1) }),
  permission: { "service.jobs": "Edit" },

  async run(ctx, { jobId }) {
    const job = await service.editableServiceJob(ctx, jobId);
    if (job instanceof CarbonError) return job;
    if (
      job.estimateStatus !== "Sent" &&
      job.estimateStatus !== "Accepted" &&
      job.estimateStatus !== "Declined"
    ) {
      return ctx.error("rule", "Only a sent or answered estimate is reopened");
    }

    const now = datetime.timestamp();
    const update = await ctx.asCaller.supabase
      .from("serviceJob")
      .update({
        estimateStatus: "Draft",
        estimateRespondedAt: null,
        estimateRespondedBy: null,
        ...(job.status === "Awaiting Approval"
          ? { status: "Open" as const }
          : {}),
        ...(job.estimateStatus === "Declined" ? { repairable: null } : {}),
        updatedBy: ctx.auditUserId,
        updatedAt: now
      })
      .eq("id", jobId)
      .eq("companyId", ctx.company.id)
      .eq("status", job.status)
      .eq("estimateStatus", job.estimateStatus)
      .select("id");
    if (update.error) {
      return ctx.error(
        "internal",
        "Failed to reopen the estimate",
        update.error
      );
    }
    if (update.data.length === 0) {
      return ctx.error("conflict", "The job changed. Reload it.");
    }
    return { id: jobId };
  }
});

/**
 * Record the customer's answer to a sent estimate.
 *
 * @remarks
 * Accepted: the repair starts, so the job goes to In Progress, and a Fixed
 * Price job's price becomes the estimate total (each line's quantity × unit
 * price). Declined: the unit
 * is not repaired (`repairable` false) and the job goes back to Open, where
 * Complete closes it and bills the evaluation time. Either way the
 * response time is stored, and `estimateRespondedBy` (who gave the answer)
 * when given. Refused unless the estimate is Sent.
 *
 * @mcp
 */
export const recordServiceJobEstimateResponse = defineServiceFn({
  input: serviceJobEstimateResponseValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { jobId, response, estimateRespondedBy }) {
    const job = await service.editableServiceJob(ctx, jobId);
    if (job instanceof CarbonError) return job;
    if (job.estimateStatus !== "Sent") {
      return ctx.error("rule", "Send the estimate before recording a response");
    }

    let fixedPrice: number | undefined;
    if (response === "Accepted" && job.billingMethod === "Fixed Price") {
      const lines = await ctx.asCaller.supabase
        .from("serviceJobEstimateLine")
        .select("quantity, unitPrice")
        .eq("serviceJobId", jobId)
        .eq("companyId", ctx.company.id);
      if (lines.error) {
        return ctx.error(
          "internal",
          "Failed to load the estimate",
          lines.error
        );
      }
      fixedPrice = round(
        lines.data.reduce(
          (sum, line) => sum + Number(line.quantity) * Number(line.unitPrice),
          0
        )
      );
    }

    const now = datetime.timestamp();
    const update = await ctx.asCaller.supabase
      .from("serviceJob")
      .update({
        estimateStatus: response,
        estimateRespondedAt: now,
        estimateRespondedBy: estimateRespondedBy || null,
        ...(response === "Accepted"
          ? { status: "In Progress" as const, fixedPrice }
          : { status: "Open" as const, repairable: false }),
        updatedBy: ctx.auditUserId,
        updatedAt: now
      })
      .eq("id", jobId)
      .eq("companyId", ctx.company.id)
      .eq("estimateStatus", "Sent")
      .select("id");
    if (update.error) {
      return ctx.error(
        "internal",
        "Failed to record the response",
        update.error
      );
    }
    if (update.data.length === 0) {
      return ctx.error("conflict", "The estimate changed. Reload it.");
    }
    return { id: jobId };
  }
});

// --- Service jobs: time ------------------------------------------------------

/**
 * Add or save a time entry on a service job.
 *
 * @remarks
 * Hours one employee worked on one day. The employee must be an active
 * employee of the company. Refused when the job is Completed, Invoiced or
 * Cancelled, or when the company has no labor cost rate (Settings →
 * Service). Then the job's time cost posts: a closed entry costs hours × the
 * cost rate, Dr the coverage account / Cr Labor Absorption. When that fails,
 * the entry is still saved and `warning` says so.
 *
 * @mcp
 */
export const upsertServiceJobTime = defineServiceFn({
  input: serviceJobTimeValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { id, ...time }) {
    const job = await service.editableServiceJob(ctx, time.serviceJobId);
    if (job instanceof CarbonError) return job;
    const refused =
      (await service.refuseUnlessEmployee(ctx, time.employeeId)) ??
      (await service.refuseWithoutLaborCostRate(ctx));
    if (refused) return refused;

    const upsert = await service.upsertServiceJobTime(
      ctx.asCaller.supabase,
      id
        ? { ...time, id, companyId: ctx.company.id, updatedBy: ctx.auditUserId }
        : { ...time, companyId: ctx.company.id, createdBy: ctx.auditUserId }
    );
    const saved = unwrap(ctx, upsert);
    if (saved instanceof CarbonError) return saved;

    const postingError = await service.postServiceJobTime(
      ctx,
      time.serviceJobId
    );
    return {
      ...saved,
      warning: postingError
        ? `Time entry saved, but its cost did not post: ${postingError}`
        : null
    };
  }
});

/**
 * Remove a time entry from a service job.
 *
 * @remarks
 * Refused when the job is Completed, Invoiced or Cancelled, or when the
 * company has no labor cost rate (Settings → Service). Then the job's time
 * cost posts again, which reverses the entry's cost; when that fails, the
 * entry is still removed and `warning` says so.
 *
 * @mcp destructive
 */
export const deleteServiceJobTime = defineServiceFn({
  input: childRowInput,
  permission: { "service.jobs": "Full" },

  async run(ctx, { serviceJobId, id }) {
    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;
    const refused = await service.refuseWithoutLaborCostRate(ctx);
    if (refused) return refused;

    const removed = unwrap(
      ctx,
      await service.deleteServiceJobTime(ctx.asCaller.supabase, {
        id,
        serviceJobId,
        companyId: ctx.company.id
      })
    );
    if (removed instanceof CarbonError) return removed;

    const postingError = await service.postServiceJobTime(ctx, serviceJobId);
    return {
      ...removed,
      warning: postingError
        ? `Time entry removed, but its cost was not reversed: ${postingError}`
        : null
    };
  }
});

/**
 * Stop every clock running on a service job.
 *
 * @remarks
 * Each running entry ends now. Its hours are the time since it started, and
 * its day is the company's day it started on. Then the job's time cost
 * posts; when that fails, the clocks are still stopped and `warning` says
 * so. Refused when the job is Completed, Invoiced or Cancelled. A job with no
 * running clock stops nothing.
 *
 * @mcp
 */
export const stopServiceJobClock = defineServiceFn({
  input: z.object({ serviceJobId: z.string().min(1) }),
  permission: { "service.jobs": "Edit" },

  async run(ctx, { serviceJobId }) {
    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;

    let stopped: string[];
    try {
      stopped = await service.stopServiceJobClocks(ctx.asSystem.pg, {
        serviceJobId,
        companyId: ctx.company.id,
        updatedBy: ctx.auditUserId
      });
    } catch (err) {
      return ctx.error("internal", "Failed to stop the clock", err);
    }

    const postingError =
      stopped.length > 0
        ? await service.postServiceJobTime(ctx, serviceJobId)
        : null;
    return {
      ids: stopped,
      warning: postingError
        ? `Clock stopped, but its cost did not post: ${postingError}`
        : null
    };
  }
});

/**
 * Set the caller's total hours on a service job for one day, from My Time.
 *
 * @remarks
 * The difference from the day's clock entries is written to the day's one
 * manual entry (no clock): saved, added, or removed at 0. The job's time
 * cost posts in the same transaction. A total below the clock entries writes
 * nothing and comes back as `warning`: clock time is edited on the job.
 * Refused when the job is Completed, Invoiced or Cancelled, or when the
 * company has no labor cost rate (Settings → Service). Like My Time and the
 * MES clock it needs only company membership: any employee may log time on
 * any open job, since more than one person works on a job. Service time
 * never goes through timesheet submit or approval. An API key needs
 * Edit on Service Jobs.
 *
 * @mcp
 */
export const setServiceJobDayHours = defineServiceFn({
  input: serviceJobDayHoursValidator,
  // Your own time, on any open job.
  permission: "employee",

  async run(ctx, input) {
    const refused =
      refuseKeyWithout(ctx, { "service.jobs": "Edit" }) ??
      (await service.refuseWithoutLaborCostRate(ctx));
    if (refused) return refused;
    return run(ctx, "setServiceJobDayHours", () =>
      service.setServiceJobDayHours(ctx.asSystem.pg, {
        ...input,
        companyId: ctx.company.id,
        userId: ctx.auditUserId,
        employeeId: ctx.auditUserId
      })
    );
  }
});

// --- Service jobs: charges ---------------------------------------------------

/**
 * Add or save a charge on a service job.
 *
 * @remarks
 * A Service item with a price, such as a trip fee. The item must be a Service
 * item of the company. Refused when the job is Completed, Invoiced or
 * Cancelled. A part is issued from stock instead, through the `issue`
 * posting.
 *
 * A charge that was a real cost (a hotel, a part bought on site) names the
 * line that paid it: `reimbursementLineId` (a Posted reimbursement) or
 * `purchaseInvoiceLineId` (a posted supplier invoice line with an account),
 * never both. Its unit cost is then that line's base amount ÷ the quantity;
 * with no link it is 0. The linked document already posted the journal, so
 * the job posts nothing. A line that already pays another charge is refused.
 *
 * @mcp
 */
export const upsertServiceJobCharge = defineServiceFn({
  input: serviceJobItemValidator,
  permission: { "service.jobs": "Edit" },

  async run(ctx, { id, ...charge }) {
    const job = await service.editableServiceJob(ctx, charge.serviceJobId);
    if (job instanceof CarbonError) return job;
    const refused = await service.refuseUnlessServiceItem(
      ctx,
      charge.itemId,
      "A charge"
    );
    if (refused) return refused;
    const cost = await service.chargeCost(ctx, { id, ...charge });
    if (cost instanceof CarbonError) return cost;

    const upsert = await service.upsertServiceJobItem(
      ctx.asCaller.supabase,
      id
        ? {
            ...charge,
            ...cost,
            id,
            companyId: ctx.company.id,
            updatedBy: ctx.auditUserId
          }
        : {
            ...charge,
            ...cost,
            companyId: ctx.company.id,
            createdBy: ctx.auditUserId
          }
    );
    if (service.isChargeCostLinkTaken(upsert.error)) {
      return ctx.error("rule", service.CHARGE_COST_LINE_TAKEN);
    }
    return unwrap(ctx, upsert);
  }
});

/**
 * Get the posted lines a service job charge's cost can be linked to
 *
 * @remarks
 * Lines of Posted reimbursements and of posted supplier invoices that post to
 * an account, newest first, at most 100 of each, with their document number,
 * description, base-currency amount and account. Lines that already pay
 * another charge are left out; the line `serviceJobItemId` is linked to is
 * always listed. `employeeId` and `supplierId` narrow the reimbursements and
 * the invoices. `coverageAccount` is the account the job's cost goes to, to
 * compare each line's account with.
 *
 * @mcp read
 */
export const getLinkableCostLines = defineServiceFn({
  input: z.object({
    serviceJobId: z.string().min(1),
    serviceJobItemId: z.string().optional(),
    employeeId: z.string().optional(),
    supplierId: z.string().optional()
  }),
  permission: { "service.jobs": "View" },

  async run(ctx, { serviceJobId, ...args }) {
    const client = ctx.asCaller.supabase;
    const [lines, coverageAccount] = await Promise.all([
      service.getLinkableCostLines(client, ctx.company.id, args),
      service.getServiceJobCoverageAccount(client, ctx.company.id, serviceJobId)
    ]);
    const result = unwrap(ctx, lines, coverageAccount);
    if (result instanceof CarbonError) return result;
    return { lines: result[0] ?? [], coverageAccount: result[1] };
  }
});

/**
 * Remove a charge from a service job.
 *
 * @remarks
 * Charges only: a part goes back to stock through the `issue` posting.
 * Refused when the job is Completed, Invoiced or Cancelled.
 *
 * @mcp destructive
 */
export const deleteServiceJobCharge = defineServiceFn({
  input: childRowInput,
  permission: { "service.jobs": "Full" },

  async run(ctx, { serviceJobId, id }) {
    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;
    return unwrap(
      ctx,
      await service.deleteServiceJobItem(ctx.asCaller.supabase, {
        id,
        serviceJobId,
        companyId: ctx.company.id
      })
    );
  }
});

// --- Service jobs: parts -----------------------------------------------------

/**
 * Issue a part from stock to a service job.
 *
 * @remarks
 * Refused when the job is Completed, Invoiced or Cancelled, or the item is
 * not the company's. A serial or batch part names the tracked entities it
 * takes in `children`, each with a quantity more than 0, in stock at the job's
 * location: each draw must fit in the one storage unit there that holds most
 * of that serial or lot. Any other part takes `quantity` (more than 0) from
 * inventory at the job's location. The stock leaves inventory through the
 * `issue` posting, which posts its cost to the job's coverage account; its
 * refusal is returned as it is.
 *
 * @mcp
 */
export const issueServiceJobPart = defineServiceFn({
  input: z.object({
    serviceJobId: z.string().min(1),
    itemId: z.string().min(1),
    unitOfMeasureCode: z.string().min(1),
    quantity: z.number().optional(),
    children: z
      .array(
        z.object({
          trackedEntityId: z.string(),
          quantity: z.number().positive()
        })
      )
      .optional()
  }),
  permission: { "service.jobs": "Edit" },

  async run(
    ctx,
    { serviceJobId, itemId, unitOfMeasureCode, quantity, children }
  ) {
    const total = children
      ? children.reduce((sum, child) => sum + child.quantity, 0)
      : (quantity ?? 0);
    if (total <= 0) {
      return ctx.error("validation", "Quantity must be greater than 0");
    }

    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;
    const owned = await refuseUnlessOwned(ctx, "item", { id: itemId });
    if (owned) return owned;

    const tracked = !!children && children.length > 0;
    const issued = await invokePosting(
      ctx,
      "issue",
      tracked
        ? {
            type: "serviceJobTrackedEntities" as const,
            serviceJobId,
            itemId,
            unitOfMeasureCode,
            children
          }
        : {
            type: "serviceJobInventory" as const,
            serviceJobId,
            itemId,
            unitOfMeasureCode,
            quantity: total
          },
      inventoryPostings.issueMaterial
    );
    if (issued.error) return unwrap(ctx, issued) as CarbonError;
    return { serviceJobId, itemId };
  }
});

/**
 * Remove a part from a service job and return it to stock.
 *
 * @remarks
 * The part must be the job's, and the job not Completed, Invoiced or
 * Cancelled. Everything still issued on the line goes back to inventory
 * through the `issue` posting, which reverses its cost from the coverage
 * account, and the line is removed. A charge is removed with
 * `deleteServiceJobCharge` instead.
 *
 * @mcp destructive
 */
export const unissueServiceJobPart = defineServiceFn({
  input: childRowInput,
  permission: { "service.jobs": "Full" },

  async run(ctx, { serviceJobId, id }) {
    const job = await service.editableServiceJob(ctx, serviceJobId);
    if (job instanceof CarbonError) return job;

    const item = await ctx.asCaller.supabase
      .from("serviceJobItem")
      .select("id")
      .eq("id", id)
      .eq("serviceJobId", serviceJobId)
      .eq("companyId", ctx.company.id)
      .eq("lineType", "Part")
      .maybeSingle();
    if (item.error) {
      return ctx.error("internal", "Failed to remove the part", item.error);
    }
    if (!item.data) return ctx.error("notFound", "Part not found");

    const returned = await invokePosting(
      ctx,
      "issue",
      { type: "serviceJobUnconsume" as const, serviceJobItemId: id },
      inventoryPostings.issueMaterial
    );
    if (returned.error) return unwrap(ctx, returned) as CarbonError;
    return { id };
  }
});

// --- Service jobs: assignments -----------------------------------------------

/**
 * Schedule a technician on a service job for a day, or save the assignment.
 *
 * @remarks
 * The employee must be an active employee of the company. A job has one
 * assignment per technician per day. Refused when the job is Completed,
 * Invoiced or Cancelled.
 *
 * @mcp
 */
export const upsertServiceJobAssignment = defineServiceFn({
  input: serviceJobAssignmentValidator,
  permission: { "service.schedule": "Edit" },

  async run(ctx, { id, ...assignment }) {
    const job = await service.editableServiceJob(ctx, assignment.serviceJobId);
    if (job instanceof CarbonError) return job;
    const refused = await service.refuseUnlessEmployee(
      ctx,
      assignment.employeeId
    );
    if (refused) return refused;

    const upsert = await service.upsertServiceJobAssignment(
      ctx.asCaller.supabase,
      id
        ? {
            ...assignment,
            id,
            companyId: ctx.company.id,
            updatedBy: ctx.auditUserId
          }
        : {
            ...assignment,
            companyId: ctx.company.id,
            createdBy: ctx.auditUserId
          }
    );
    if (upsert.error?.code === "23505") {
      return ctx.error(
        "conflict",
        "The job is already scheduled for this technician on this day"
      );
    }
    return unwrap(ctx, upsert);
  }
});

/**
 * Move a service job assignment to another technician or day.
 *
 * @remarks
 * When the job is already scheduled for that technician on that day, the two
 * merge and their planned hours add. The employee must be an active employee
 * of the company. Refused when the job is Completed, Invoiced or Cancelled.
 *
 * @mcp
 */
export const moveServiceJobAssignment = defineServiceFn({
  input: serviceJobAssignmentMoveValidator,
  permission: { "service.schedule": "Edit" },

  async run(ctx, { id, employeeId, scheduledDate }) {
    const assignment = await ctx.asCaller.supabase
      .from("serviceJobAssignment")
      .select("id, serviceJobId")
      .eq("id", id)
      .eq("companyId", ctx.company.id)
      .maybeSingle();
    if (assignment.error) {
      return ctx.error(
        "internal",
        "Failed to load the assignment",
        assignment.error
      );
    }
    if (!assignment.data) return ctx.error("notFound", "Assignment not found");

    const job = await service.editableServiceJob(
      ctx,
      assignment.data.serviceJobId
    );
    if (job instanceof CarbonError) return job;
    const refused = await service.refuseUnlessEmployee(ctx, employeeId);
    if (refused) return refused;

    return service.moveServiceJobAssignment(ctx.asSystem.pg, {
      id,
      companyId: ctx.company.id,
      userId: ctx.auditUserId,
      employeeId,
      scheduledDate
    });
  }
});

/**
 * Remove a technician's assignment from a service job.
 *
 * @remarks
 * Refused when the job is Completed, Invoiced or Cancelled.
 *
 * @mcp destructive
 */
export const deleteServiceJobAssignment = defineServiceFn({
  input: z.object({ id: z.string().min(1) }),
  permission: { "service.schedule": "Full" },

  async run(ctx, { id }) {
    const assignment = await ctx.asCaller.supabase
      .from("serviceJobAssignment")
      .select("id, serviceJobId")
      .eq("id", id)
      .eq("companyId", ctx.company.id)
      .maybeSingle();
    if (assignment.error) {
      return ctx.error(
        "internal",
        "Failed to load the assignment",
        assignment.error
      );
    }
    if (!assignment.data) return ctx.error("notFound", "Assignment not found");

    const job = await service.editableServiceJob(
      ctx,
      assignment.data.serviceJobId
    );
    if (job instanceof CarbonError) return job;

    return unwrap(
      ctx,
      await service.deleteServiceJobAssignment(ctx.asCaller.supabase, {
        id,
        companyId: ctx.company.id
      })
    );
  }
});

// --- Service visits --------------------------------------------------------------

const visitId = z.object({ serviceVisitId: z.string().min(1) });

const visitReason = z.string().trim().min(1).max(2000);

/**
 * Get service visits
 *
 * @remarks
 * By day, each with its type, crew, customer, site and order.
 *
 * @mcp read
 */
export const getServiceVisits = defineServiceFn({
  input: z.looseObject({
    limit: z
      .number()
      .int()
      .describe("Rows per page. Left out, the read is not paged.")
      .optional(),
    offset: z.number().int().default(0),
    startDate: z.string().nullable().optional(),
    endDate: z.string().nullable().optional(),
    statuses: z.array(z.enum(visitStatuses)).nullable().optional(),
    salesOrderId: z.string().nullable().optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    return paged(
      ctx,
      await service.getServiceVisits(
        ctx.asCaller.supabase,
        ctx.company.id,
        payload(ctx, input).build() as never
      )
    );
  }
});

/**
 * Get a service visit with its pieces, its log and its authorization
 *
 * @mcp read
 */
export const getServiceVisit = defineServiceFn({
  input: visitId,
  permission: { "service.visits": "View" },
  async run(ctx, { serviceVisitId }) {
    const client = ctx.asCaller.supabase;
    const companyId = ctx.company.id;
    const [visit, pieces, events] = await Promise.all([
      service.getServiceVisit(client, companyId, serviceVisitId),
      service.getServiceVisitPieces(client, companyId, serviceVisitId),
      service.getServiceVisitEvents(client, companyId, serviceVisitId)
    ]);
    if (visit.error) return service.visitReadError(ctx, visit.error);
    if (pieces.error || events.error) {
      return ctx.error(
        "internal",
        "Failed to load the visit",
        pieces.error ?? events.error
      );
    }
    const [request, approver, required, lines] = await Promise.all([
      service.getServiceVisitRequest(
        ctx.asSystem.supabase,
        companyId,
        serviceVisitId
      ),
      canApproveRequest(
        ctx.asSystem.supabase,
        { amount: null, documentType: "serviceVisit", companyId },
        ctx.auditUserId
      ),
      isApprovalRequired(ctx.asSystem.supabase, "serviceVisit", companyId),
      visit.data.salesOrderId
        ? service.getVisitOrderLines(client, companyId, visit.data.salesOrderId)
        : null
    ]);
    if (request.error) {
      return ctx.error(
        "internal",
        "Failed to load the authorization",
        request.error
      );
    }
    let canDecide = approver;
    if (canDecide && request.data?.status === "Pending") {
      const mapped = await sql<{ linked: boolean }>`SELECT EXISTS (
        SELECT 1 FROM "serviceVisitRequest" r JOIN "serviceVisitLegacyRequest" m
          ON m."requestId"=r.id AND m."companyId"=r."companyId"
        WHERE r."companyId"=${companyId} AND r."changeApprovalId"=${request.data.id}
          AND r."requestType" IN ('cancellation','reschedule')) AS linked`.execute(
        ctx.asSystem.pg
      );
      if (mapped.rows[0]?.linked)
        canDecide = (await service.legacyChangeAuthorizer(ctx)).ok;
    }
    if (lines?.error) {
      return ctx.error(
        "internal",
        "Failed to load the order lines",
        lines.error
      );
    }
    // The appointment table is service-only. Read only after the caller has
    // passed the visit's own RLS, and expose only the location for that visit.
    const appointment = await sql<{
      provenance: string;
      legacySnapshot: unknown;
    }>`
      SELECT provenance, "legacySnapshot" FROM "serviceVisitLegacyAppointment"
      WHERE "companyId" = ${companyId}
        AND "externalId" = public.service_visit_legacy_appointment_id(${companyId}, ${serviceVisitId})`.execute(
      ctx.asSystem.pg
    );
    const visitLocation = resolveVisitLocation(
      visit.data.locationSnapshot,
      appointment.rows[0] ?? null,
      visit.data.destination
    );
    const legacyChange = await sql<{
      linked: boolean;
      cancellationPending: boolean;
      reschedulePending: boolean;
    }>`SELECT
      (public.service_visit_legacy_appointment_id(${companyId},${serviceVisitId}) IS NOT NULL
        OR EXISTS (SELECT 1 FROM "serviceVisitReservation" b WHERE b."companyId"=${companyId}
          AND b."serviceVisitId"=${serviceVisitId} AND b.integration='legacy-citas')) AS linked,
      EXISTS (SELECT 1 FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b
        ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
        WHERE r."companyId"=${companyId} AND b."serviceVisitId"=${serviceVisitId}
          AND r."requestType"='cancellation' AND r.status IN ('submitted','under_review','accepted')) AS "cancellationPending",
      EXISTS (SELECT 1 FROM "serviceVisitRequest" r JOIN "serviceVisitReservation" b
        ON b.id=r."targetReservationId" AND b."companyId"=r."companyId"
        WHERE r."companyId"=${companyId} AND b."serviceVisitId"=${serviceVisitId}
          AND r."requestType"='reschedule' AND r.status IN ('submitted','under_review','accepted')) AS "reschedulePending"`.execute(
      ctx.asSystem.pg
    );
    const legacyBookings = legacyChange.rows[0]?.linked
      ? await sql<{
          bookingId: string;
          version: number;
          status: string;
          deferredCrewId: string | null;
          deferredCrewName: string | null;
          resources: Array<{
            externalId: string;
            name: string;
            resourceType: string;
          }>;
        }>`SELECT
        b."externalId"::text AS "bookingId", b.version, b.status, b."deferredCrewId", planned.name AS "deferredCrewName",
        COALESCE((SELECT jsonb_agg(jsonb_build_object('externalId',r."externalId"::text,'resourceType',r."resourceType",
          'name',COALESCE(NULLIF(u."fullName",''),NULLIF(concat_ws(' ',u."firstName",u."lastName"),''),c.name,a.name,l.name,r.id)) ORDER BY x."isPrimary" DESC,r.id)
          FROM "serviceVisitReservationResource" x JOIN "serviceVisitResource" r ON r.id=x."resourceId" AND r."companyId"=x."companyId"
          LEFT JOIN "user" u ON u.id=r."employeeId" LEFT JOIN crew c ON c.id=r."crewId" AND c."companyId"=r."companyId"
          LEFT JOIN "fixedAsset" a ON a.id=r."fixedAssetId" AND a."companyId"=r."companyId"
          LEFT JOIN location l ON l.id=r."locationId" AND l."companyId"=r."companyId"
          WHERE x."companyId"=b."companyId" AND x."reservationId"=b.id AND x."blocksCapacity"), '[]'::jsonb) AS resources
        FROM "serviceVisitReservation" b LEFT JOIN crew planned ON planned.id=b."deferredCrewId" AND planned."companyId"=b."companyId"
        WHERE b."companyId"=${companyId} AND b."serviceVisitId"=${serviceVisitId}
          AND b.integration='legacy-citas' AND b.status IN ('tentative','scheduled','dispatched','traveling','on_site') ORDER BY b.id LIMIT 2`.execute(
          ctx.asSystem.pg
        )
      : null;
    const reviewer =
      ctx.actor.type === "user" && ctx.actor.role === "employee"
        ? await sql<{ allowed: boolean }>`SELECT EXISTS (
          SELECT 1 FROM employee e
          JOIN "employeeType" t ON t.id = e."employeeTypeId" AND t."companyId" = e."companyId"
          JOIN "userToCompany" u ON u."userId" = e.id AND u."companyId" = e."companyId" AND u.role = 'employee'
          WHERE e.id = ${ctx.actor.userId} AND e."companyId" = ${companyId}
            AND e.active AND t."systemType" = 'Admin'
        ) AS allowed`.execute(ctx.asSystem.pg)
        : null;
    return {
      visit: visit.data,
      visitLocation,
      legacyChange: legacyChange.rows[0],
      legacyBooking:
        legacyBookings?.rows.length === 1 &&
        ["scheduled", "dispatched"].includes(legacyBookings.rows[0].status)
          ? legacyBookings.rows[0]
          : null,
      legacyPendingCrew:
        legacyBookings?.rows.length === 1 &&
        legacyBookings.rows[0].status === "tentative" &&
        legacyBookings.rows[0].deferredCrewId
          ? {
              id: legacyBookings.rows[0].deferredCrewId,
              name: legacyBookings.rows[0].deferredCrewName
            }
          : null,
      canReview: reviewer?.rows[0]?.allowed === true,
      pieces: pieces.data,
      events: events.data,
      request: request.data,
      approver: canDecide,
      required,
      lines: lines?.data ?? []
    };
  }
});

/**
 * Get the visit types of the company
 *
 * @mcp read
 */
export const getServiceVisitTypes = defineServiceFn({
  input: z.object({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    await service.seedVisitTypes(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      userId: ctx.auditUserId
    });
    return unwrap(
      ctx,
      await service.getServiceVisitTypes(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/** Read visit types for the type settings pages under their own permission. */
export const getVisitTypesForSettings = defineServiceFn({
  input: z.object({}),
  permission: { "service.visitTypes": "View" },
  async run(ctx) {
    // Carbon widens View entry gates to sibling pages. Settings still require
    // the exact visit-types page permission before reading or seeding.
    if (!ctx.can({ "service.visitTypes": "View" })) {
      return ctx.error("forbidden", "Visit type access is required");
    }
    await service.seedVisitTypes(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      userId: ctx.auditUserId
    });
    return unwrap(
      ctx,
      await service.getServiceVisitTypes(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/**
 * Get the crews of the company
 *
 * @mcp read
 */
export const getCrews = defineServiceFn({
  input: z.object({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    return unwrap(
      ctx,
      await service.getCrews(ctx.asCaller.supabase, ctx.company.id)
    );
  }
});

/**
 * Get the crews with their people and the groups a crew can be made of
 *
 * @mcp read
 */
export const getCrewRoster = defineServiceFn({
  input: z.object({}),
  permission: { "resources.crews": "View" },
  async run(ctx) {
    const client = ctx.asCaller.supabase;
    const [crews, groups] = await Promise.all([
      service.getCrews(client, ctx.company.id),
      service.getCrewGroups(client, ctx.company.id)
    ]);
    const members = await service.getMembersOfCrews(
      ctx.asSystem.pg,
      ctx.company.id,
      crews.data ?? []
    );
    const failed = crews.error ?? groups.error ?? members.error;
    if (failed)
      return ctx.error("internal", "Failed to load the crews", failed);
    return {
      crews: crews.data ?? [],
      groups: groups.data ?? [],
      members: members.data ?? []
    };
  }
});

/**
 * Get who is in each crew
 *
 * @mcp read
 */
export const getCrewMembers = defineServiceFn({
  input: z.object({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    return service.getCrewMembers(ctx.asSystem.pg, ctx.company.id);
  }
});

/**
 * Get how many visits are in each state
 *
 * @mcp read
 */
export const getServiceVisitCounts = defineServiceFn({
  input: z.object({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    return service.countServiceVisits(ctx.asSystem.pg, ctx.company.id);
  }
});

/**
 * Get the orders a visit of a customer can belong to
 *
 * @mcp read
 */
export const getVisitOrders = defineServiceFn({
  input: z.object({ customerId: z.string().min(1) }),
  permission: { "service.visits": "View" },
  async run(ctx, { customerId }) {
    return unwrap(
      ctx,
      await service.getVisitOrders(
        ctx.asCaller.supabase,
        ctx.company.id,
        customerId
      )
    );
  }
});

/** Read an order's reconciled SAE folio for an integration administrator. */
export const getSaeOrderMapping = defineServiceFn({
  input: z.object({ orderId: z.string().min(1) }),
  permission: { "settings.integrations": "Edit", "sales.salesOrders": "View" },
  async run(ctx, { orderId }) {
    const order = await ctx.asCaller.supabase
      .from("salesOrder")
      .select("id")
      .eq("companyId", ctx.company.id)
      .eq("id", orderId)
      .maybeSingle();
    if (order.error)
      return ctx.error("internal", "Failed to load the order", order.error);
    if (!order.data) return ctx.error("notFound", "Order not found");
    return service.getSaeOrderMapping(ctx.asSystem.pg, ctx.company.id, orderId);
  }
});

/**
 * Reconcile one Carbon order with its verified SAE folio.
 *
 * @remarks
 * Both identifiers must have been checked against the source. A folio and an
 * order each belong to at most one mapping within the company; an existing
 * mapping cannot be silently reassigned by a snapshot or a later request.
 *
 * @mcp
 */
export const reconcileSaeOrder = defineServiceFn({
  input: z.object({
    orderId: z.string().min(1),
    folio: z.string().trim().min(1).max(100),
    verified: z.literal(true)
  }),
  permission: { "settings.integrations": "Edit", "sales.salesOrders": "View" },
  async run(ctx, { orderId, folio }) {
    const order = await ctx.asCaller.supabase
      .from("salesOrder")
      .select("id")
      .eq("companyId", ctx.company.id)
      .eq("id", orderId)
      .maybeSingle();
    if (order.error)
      return ctx.error("internal", "Failed to load the order", order.error);
    if (!order.data) return ctx.error("notFound", "Order not found");
    const mapping = await service.reconcileSaeOrder(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      orderId,
      folio,
      userId: ctx.auditUserId
    });
    if (!mapping)
      return ctx.error("rule", "The order or folio is already mapped");
    return mapping;
  }
});

/**
 * Get the finished orders that still have no installation
 *
 * @mcp read
 */
export const getOrdersToInstall = defineServiceFn({
  input: z.object({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    const sae = await service.usesSaeForVisits(ctx.asSystem.pg, ctx.company.id);
    const orders = await service.getOrdersToInstall(
      ctx.asCaller.supabase,
      ctx.company.id,
      sae
    );
    if (orders.error) {
      return ctx.error("internal", "Failed to load the orders", orders.error);
    }
    if (
      sae !== (await service.usesSaeForVisits(ctx.asSystem.pg, ctx.company.id))
    ) {
      return ctx.error(
        "rule",
        "VISIT_SAE_UNKNOWN: the SAE integration changed; reload the agenda"
      );
    }
    if (sae) {
      const eligibility = await service.getSaeQueueEligibility(
        ctx.asSystem.pg,
        ctx.company.id,
        orders.data.map((order) => order.id)
      );
      if (
        !eligibility ||
        orders.data.some((order) => eligibility.get(order.id) == null)
      ) {
        return ctx.error(
          "rule",
          "VISIT_SAE_UNKNOWN: SAE data is incomplete or expired; refresh the integration"
        );
      }
      return orders.data
        .filter(
          (order) =>
            eligibility.get(order.id) &&
            waitsForInstallation({ visits: order.visits })
        )
        .map(({ visits: _visits, ...order }) => order);
    }
    return orders.data
      .filter((order) => waitsForInstallation(order))
      .map(({ visits: _visits, ...order }) => order);
  }
});

/**
 * Schedule a visit.
 *
 * @remarks
 * The slot is taken at once. When the company asks for an authorization the
 * visit waits for it; otherwise it is scheduled. A whole-day type takes the day.
 *
 * @mcp
 */
export const createServiceVisit = defineServiceFn({
  input: serviceVisitValidator,
  permission: { "service.visits": "Create" },
  async run(ctx, input) {
    const { customerId } = input;
    const refused =
      (await refuseUnlessOwned(ctx, "customer", { id: customerId })) ??
      (await refuseUnlessOwned(ctx, "customerLocation", {
        id: input.customerLocationId,
        customerId
      })) ??
      (input.customerContactId
        ? await refuseUnlessOwned(ctx, "customerContact", {
            id: input.customerContactId,
            customerId
          })
        : null) ??
      (input.salesOrderId
        ? await refuseUnlessOwned(ctx, "salesOrder", {
            id: input.salesOrderId,
            customerId
          })
        : null) ??
      (input.crewId
        ? await refuseUnlessOwned(ctx, "crew", { id: input.crewId })
        : null);
    if (refused) return refused;
    const type = await ctx.asCaller.supabase
      .from("serviceVisitType")
      .select("wholeDay, kind")
      .eq("id", input.visitTypeId)
      .eq("companyId", ctx.company.id)
      .maybeSingle();
    if (type.error) {
      return ctx.error("internal", "Failed to load the type", type.error);
    }
    if (!type.data) return ctx.error("notFound", "Visit type not found");
    if (type.data.kind === "Installation" && !input.salesOrderId) {
      return ctx.error(
        "rule",
        "VISIT_ORDER_REQUIRED: an installation needs an order"
      );
    }
    const written = await service.insertServiceVisit(ctx, {
      visitTypeId: input.visitTypeId,
      customerId,
      customerLocationId: input.customerLocationId,
      customerContactId: input.customerContactId ?? null,
      visitDate: input.visitDate,
      slot: slotFor(type.data.wholeDay, input.slot),
      crewId: input.crewId ?? null,
      salesOrderId: input.salesOrderId ?? null,
      billable: input.billable,
      notes: input.notes ?? null,
      destination: input.destination ?? null
    });
    return written.ok ? written.value : ctx.error("rule", written.reason);
  }
});

/**
 * Change the day, half day or crew of a scheduled visit.
 *
 * @remarks
 * A new visit is created and linked; the old one keeps its slot until the new
 * one is authorized, and closes then.
 *
 * @mcp
 */
export const rescheduleServiceVisit = defineServiceFn({
  input: visitId.extend(visitRescheduleValidator.shape),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, visitDate, slot, crewId, reason }) {
    const visit = await service.getServiceVisit(
      ctx.asCaller.supabase,
      ctx.company.id,
      serviceVisitId
    );
    if (visit.error) return service.visitReadError(ctx, visit.error);
    const legacy = await sql<{ linked: boolean }>`SELECT
      public.service_visit_legacy_appointment_id(${ctx.company.id},${serviceVisitId}) IS NOT NULL
      OR EXISTS (SELECT 1 FROM "serviceVisitReservation" WHERE "companyId"=${ctx.company.id}
        AND "serviceVisitId"=${serviceVisitId} AND integration='legacy-citas') AS linked`.execute(
      ctx.asSystem.pg
    );
    if (legacy.rows[0]?.linked)
      return ctx.error(
        "rule",
        "This visit must be rescheduled through a reconciled change request"
      );
    if (!["Scheduled", "Not Done"].includes(visit.data.status)) {
      return ctx.error(
        "rule",
        "VISIT_TRANSITION: only a scheduled visit moves"
      );
    }
    if (crewId) {
      const refused = await refuseUnlessOwned(ctx, "crew", { id: crewId });
      if (refused) return refused;
    }
    const written = await service.insertServiceVisit(
      ctx,
      {
        visitTypeId: visit.data.visitTypeId,
        customerId: visit.data.customerId,
        customerLocationId: visit.data.customerLocationId,
        customerContactId: visit.data.customerContactId,
        visitDate,
        slot: slotFor(visit.data.type?.wholeDay ?? false, slot),
        crewId: crewId ?? null,
        salesOrderId: visit.data.salesOrderId,
        billable: visit.data.billable,
        notes: visit.data.notes,
        destination: visit.data.destination,
        rescheduledFromId: serviceVisitId
      },
      reason
    );
    return written.ok ? written.value : ctx.error("rule", written.reason);
  }
});

/**
 * Decide a visit's request: its schedule, its change or its cancellation.
 *
 * @remarks
 * Only an approver. Rejecting needs a reason. The crew is told when it is
 * authorized.
 */
export const decideServiceVisit = defineServiceFn({
  input: visitId.extend({
    decision: z.enum(["Approved", "Rejected"]),
    notes: z.string().trim().max(2000).optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, { serviceVisitId, decision, notes }) {
    const refused = await refuseUnlessOwned(ctx, "serviceVisit", {
      id: serviceVisitId
    });
    if (refused) return refused;
    const change = await sql<{ linked: boolean }>`SELECT EXISTS (
      SELECT 1 FROM "serviceVisitRequest" r JOIN "approvalRequest" a
        ON a.id=r."changeApprovalId" AND a."companyId"=r."companyId"
      JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
      WHERE r."companyId"=${ctx.company.id} AND a."documentId"=${serviceVisitId} AND a.status='Pending'
        AND r."requestType" IN ('cancellation','reschedule')
    ) AS linked`.execute(ctx.asSystem.pg);
    if (change.rows[0]?.linked) {
      const authorized = await service.legacyChangeAuthorizer(ctx);
      if (!authorized.ok)
        return ctx.error(
          authorized.reason,
          "The change authorizer could not be verified"
        );
    }
    const approver = await canApproveRequest(
      ctx.asSystem.supabase,
      {
        amount: null,
        documentType: "serviceVisit",
        companyId: ctx.company.id
      },
      ctx.auditUserId
    );
    if (!approver) {
      return ctx.error("forbidden", "Only an approver decides a visit");
    }
    if (decision === "Rejected" && !notes) {
      return ctx.error("validation", "Rejecting needs a reason");
    }
    const decided = await service.decideServiceVisitRequest(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      decision,
      notes: notes || null,
      userId: ctx.auditUserId
    });
    if (!decided.ok) return ctx.error("rule", decided.reason);
    try {
      const crew =
        decision === "Approved"
          ? await service.getVisitCrewUserIds(
              ctx.asSystem.pg,
              ctx.company.id,
              serviceVisitId
            )
          : [];
      await service.notifyVisit(
        ctx,
        decision === "Approved"
          ? NotificationEvent.ApprovalApproved
          : NotificationEvent.ApprovalRejected,
        serviceVisitId,
        [
          ...(decided.value.requestedBy ? [decided.value.requestedBy] : []),
          ...crew
        ]
      );
    } catch (error) {
      logger.error("Failed to notify a decided service visit", { error });
    }
    return { serviceVisitId, decision };
  }
});

/**
 * Cancel a visit.
 *
 * @remarks
 * One that still waits is withdrawn. A scheduled one is cancelled at once, or
 * its cancellation is requested when the company asks for an authorization.
 *
 * @mcp
 */
export const cancelServiceVisit = defineServiceFn({
  input: visitId.extend({
    reason: visitReason,
    idempotencyKey: z.string().min(8).max(200).optional()
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, reason, idempotencyKey }) {
    const visit = await service.getServiceVisit(
      ctx.asCaller.supabase,
      ctx.company.id,
      serviceVisitId
    );
    if (visit.error) return service.visitReadError(ctx, visit.error);
    const legacy = await sql<{ linked: boolean; bookings: string[] }>`SELECT
      public.service_visit_legacy_appointment_id(${ctx.company.id},${serviceVisitId}) IS NOT NULL
      OR EXISTS (SELECT 1 FROM "serviceVisitReservation" WHERE "companyId"=${ctx.company.id}
        AND "serviceVisitId"=${serviceVisitId} AND integration='legacy-citas') AS linked,
      ARRAY(SELECT "externalId"::text FROM "serviceVisitReservation" WHERE "companyId"=${ctx.company.id}
        AND "serviceVisitId"=${serviceVisitId} AND integration='legacy-citas') AS bookings`.execute(
      ctx.asSystem.pg
    );
    if (legacy.rows[0]?.linked) {
      const bookings = legacy.rows[0].bookings;
      if (bookings.length !== 1 || !idempotencyKey)
        return ctx.error(
          "rule",
          "The legacy reservation must be reconciled before requesting cancellation"
        );
      const source = getLegacyVisitClient();
      if (!source)
        return ctx.error("unavailable", "The staff source is unavailable");
      const requested = await service.requestOfficeCancellation(ctx, source, {
        bookingId: bookings[0],
        reason,
        idempotencyKey
      });
      if (!requested.ok)
        return ctx.error(
          requested.reason === "forbidden"
            ? "forbidden"
            : requested.reason === "unavailable"
              ? "unavailable"
              : requested.reason === "conflict"
                ? "conflict"
                : "rule",
          "The cancellation request could not be created"
        );
      return { serviceVisitId, waits: true };
    }
    if (visit.data.status === "Scheduled") {
      const waits = await isApprovalRequired(
        ctx.asSystem.supabase,
        "serviceVisit",
        ctx.company.id
      );
      if (waits) {
        const request = await service.requestVisitCancellation(
          ctx,
          serviceVisitId,
          reason
        );
        if (request.error) return ctx.error("conflict", request.error.message);
        await service.notifyVisitApprovers(ctx, serviceVisitId);
        return { serviceVisitId, waits };
      }
    }
    const written = await service.withdrawServiceVisit(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      reason
    });
    return written.ok
      ? { serviceVisitId, waits: false }
      : ctx.error("rule", written.reason);
  }
});

/**
 * Report a visit's field progress: start, arrive, finish or not done.
 *
 * @remarks
 * Only the people of its crew report it; a crew without users is reported by
 * whoever edits visits. Not done needs a reason.
 *
 * @mcp
 */
export const reportServiceVisit = defineServiceFn({
  input: visitId.extend({
    step: z.enum(["start", "arrive", "finish", "notDone"]),
    reason: z.string().trim().max(2000).optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, { serviceVisitId, step, reason }) {
    const visit = await service.getServiceVisit(
      ctx.asCaller.supabase,
      ctx.company.id,
      serviceVisitId
    );
    if (visit.error) return service.visitReadError(ctx, visit.error);
    const crew = await service.getVisitCrewUserIds(
      ctx.asSystem.pg,
      ctx.company.id,
      serviceVisitId
    );
    const reports =
      crew.length > 0
        ? crew.includes(ctx.auditUserId)
        : ctx.actor.type === "system" ||
          holdsGate(
            ctx.actor.permissions,
            { "service.visits": "Edit" },
            ctx.company.id
          );
    if (!reports) {
      return ctx.error("forbidden", "Only its crew reports a visit");
    }
    if (step === "notDone" && !reason) {
      return ctx.error("validation", "Not done needs a reason");
    }
    if (step === "arrive" && visit.data.status !== "In Progress") {
      return ctx.error("rule", "VISIT_TRANSITION: the visit has not started");
    }
    const written = await service.reportFieldVisit(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      from: visit.data.status,
      step,
      reason: reason ?? null
    });
    if (!written.ok) return ctx.error("rule", written.reason);
    if (!written.value.updated)
      return ctx.error("conflict", "VISIT_TRANSITION: the visit changed");
    return { serviceVisitId, step };
  }
});

/**
 * Record one checklist item while the visit is in progress.
 *
 * @mcp
 */
export const markServiceVisitChecklist = defineServiceFn({
  input: visitId.extend({
    position: z.number().int().min(0).max(29),
    checked: z.boolean()
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, position, checked }) {
    const refused = await refuseUnlessOwned(ctx, "serviceVisit", {
      id: serviceVisitId
    });
    if (refused) return refused;
    const written = await service.markServiceVisitChecklist(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      position,
      checked
    });
    return written.ok ? { serviceVisitId } : ctx.error("rule", written.reason);
  }
});

/**
 * Validate a finished visit or send it back.
 *
 * @remarks
 * Never by its own crew. Sending it back needs a comment; a measurement or an
 * installation needs its pieces.
 *
 * @mcp
 */
export const validateServiceVisit = defineServiceFn({
  input: visitId.extend({
    outcome: z.enum(["Completed", "Returned"]),
    rating: z.number().int().min(1).max(5).optional(),
    comment: z.string().trim().max(2000).optional()
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, outcome, rating, comment }) {
    if (outcome === "Returned" && !comment) {
      return ctx.error("validation", "Sending it back needs a comment");
    }
    const refused = await refuseUnlessOwned(ctx, "serviceVisit", {
      id: serviceVisitId
    });
    if (refused) return refused;
    const written = await service.updateServiceVisit(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      expectedStatus: "To Validate",
      set:
        outcome === "Completed"
          ? {
              status: "Completed",
              validatedBy: ctx.auditUserId,
              validatedAt: datetime.timestamp(),
              rating: rating ?? null,
              comment: comment ?? null
            }
          : { status: "In Progress", comment, rating: rating ?? null }
    });
    if (!written.ok) return ctx.error("rule", written.reason);
    if (!written.value.updated)
      return ctx.error("conflict", "VISIT_TRANSITION: the visit changed");
    return { serviceVisitId, outcome };
  }
});

/**
 * Set the crew or the notes of a visit, or record that the customer confirmed.
 * A notes edit must supply the notes it was based on; a stale edit is refused.
 *
 * @mcp
 */
export const updateServiceVisit = defineServiceFn({
  input: visitId.extend({
    crewId: z.string().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    expectedNotes: z.string().max(2000).nullable().optional(),
    customerConfirmed: z.literal(true).optional()
  }),
  permission: { "service.visits": "Edit" },
  async run(
    ctx,
    { serviceVisitId, crewId, notes, expectedNotes, customerConfirmed }
  ) {
    if (notes !== undefined && expectedNotes === undefined) {
      return ctx.error("validation", "The original notes are required");
    }
    const refused =
      (await refuseUnlessOwned(ctx, "serviceVisit", { id: serviceVisitId })) ??
      (crewId ? await refuseUnlessOwned(ctx, "crew", { id: crewId }) : null);
    if (refused) return refused;
    if (crewId !== undefined) {
      const legacy = await sql<{ linked: boolean }>`SELECT
        public.service_visit_legacy_appointment_id(${ctx.company.id},${serviceVisitId}) IS NOT NULL
        OR EXISTS (SELECT 1 FROM "serviceVisitReservation" WHERE "companyId"=${ctx.company.id}
          AND "serviceVisitId"=${serviceVisitId} AND integration='legacy-citas') AS linked`.execute(
        ctx.asSystem.pg
      );
      if (legacy.rows[0]?.linked)
        return ctx.error(
          "rule",
          "The crew must be changed through a reconciled reservation"
        );
    }
    const written = await service.updateServiceVisit(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      ...(notes !== undefined ? { expectedNotes } : {}),
      set: {
        ...(crewId !== undefined ? { crewId } : {}),
        ...(notes !== undefined ? { notes } : {}),
        ...(customerConfirmed
          ? { customerConfirmedAt: datetime.timestamp() }
          : {})
      }
    });
    if (!written.ok) return ctx.error("rule", written.reason);
    if (!written.value.updated)
      return ctx.error("conflict", "VISIT_TRANSITION: the visit changed");
    return { serviceVisitId };
  }
});

/**
 * Open the service job of a billable visit.
 *
 * @remarks
 * Once per visit; the job carries the accounting. Refused on a visit that is
 * not billable.
 *
 * @mcp
 */
export const openServiceVisitJob = defineServiceFn({
  input: visitId.extend({ locationId: z.string().min(1) }),
  permission: { "service.visits": "Edit", "service.jobs": "Create" },
  async run(ctx, { serviceVisitId, locationId }) {
    const refused = await refuseUnlessOwned(ctx, "location", {
      id: locationId
    });
    if (refused) return refused;
    const opened = await service.openVisitJob(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      locationId,
      userId: ctx.auditUserId
    });
    return opened.ok ? opened.value : ctx.error("rule", opened.reason);
  }
});

/**
 * Save one measured or installed piece of a visit.
 *
 * @mcp
 */
export const upsertServiceVisitPiece = defineServiceFn({
  input: visitId.extend(visitPieceValidator.shape),
  permission: { "service.visits": "Edit" },
  async run(
    ctx,
    { serviceVisitId, id, expectedVersion, salesOrderLineId, ...piece }
  ) {
    if (id && expectedVersion === undefined)
      return ctx.error(
        "conflict",
        "VISIT_PIECE_CHANGED: a piece version is required"
      );
    const visit = await service.getServiceVisit(
      ctx.asCaller.supabase,
      ctx.company.id,
      serviceVisitId
    );
    if (visit.error) return service.visitReadError(ctx, visit.error);
    if (salesOrderLineId) {
      if (!visit.data.salesOrderId) {
        return ctx.error("rule", "The visit has no order");
      }
      const refused = await refuseUnlessOwned(ctx, "salesOrderLine", {
        id: salesOrderLineId,
        salesOrderId: visit.data.salesOrderId
      });
      if (refused) return refused;
    }
    const written = await service.saveVisitPiece(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      userId: ctx.auditUserId,
      id,
      expectedVersion,
      piece: {
        label: piece.label,
        area: piece.area ?? null,
        width: piece.width,
        height: piece.height,
        salesOrderLineId: salesOrderLineId ?? null
      }
    });
    if (!written.ok) return ctx.error("rule", written.reason);
    if (!written.value.id)
      return ctx.error(
        "conflict",
        "VISIT_PIECE_CHANGED: the piece changed or was removed"
      );
    return { id: written.value.id };
  }
});

/**
 * Delete one piece of a visit.
 *
 * @mcp
 */
export const deleteServiceVisitPiece = defineServiceFn({
  input: visitId.extend({
    id: z.string().min(1),
    expectedVersion: z.number().int().nonnegative()
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, id, expectedVersion }) {
    const written = await service.deleteVisitPiece(ctx.asSystem.pg, {
      companyId: ctx.company.id,
      serviceVisitId,
      id,
      expectedVersion
    });
    if (!written.ok) return ctx.error("rule", written.reason);
    if (!written.value.deleted)
      return ctx.error(
        "conflict",
        "VISIT_PIECE_CHANGED: the piece changed or was removed"
      );
    return { id };
  }
});

/**
 * Save a crew.
 *
 * @remarks
 * A crew of employees points to their group; a contractor's crew has a supplier.
 *
 * @mcp
 */
export const upsertCrew = defineServiceFn({
  input: crewValidator,
  permission: { "resources.crews": "Edit" },
  async run(ctx, { id, groupId, supplierId, phone, ...crew }) {
    const refused =
      (groupId
        ? await refuseUnlessOwned(ctx, "group", { id: groupId })
        : null) ??
      (supplierId
        ? await refuseUnlessOwned(ctx, "supplier", { id: supplierId })
        : null);
    if (refused) return refused;
    const row = {
      ...crew,
      groupId: groupId ?? null,
      supplierId: supplierId ?? null,
      phone: phone ?? null
    };
    const client = ctx.asCaller.supabase;
    const write = id
      ? await client
          .from("crew")
          .update({ ...row, updatedBy: ctx.auditUserId })
          .eq("id", id)
          .eq("companyId", ctx.company.id)
          .select("id")
          .single()
      : await client
          .from("crew")
          .insert({
            ...row,
            companyId: ctx.company.id,
            createdBy: ctx.auditUserId
          })
          .select("id")
          .single();
    if (isUniqueViolation(write.error)) {
      return ctx.error("conflict", "A crew with this name already exists");
    }
    return unwrap(ctx, write);
  }
});

/**
 * Save a visit type.
 *
 * @mcp
 */
export const upsertServiceVisitType = defineServiceFn({
  input: visitTypeValidator,
  permission: { "service.visitTypes": "Edit" },
  async run(
    ctx,
    {
      id,
      signatureRequirement,
      completionConfigured,
      completionChecklist,
      completionBefore,
      completionAfter,
      completionGeneral,
      ...type
    }
  ) {
    const client = ctx.asCaller.supabase;
    const signatureRule =
      signatureRequirement === undefined
        ? {}
        : { requiresSignature: signatureRequirement === "required" };
    const completionRule =
      completionConfigured === "yes"
        ? {
            completionPolicy: {
              checklist: (completionChecklist ?? "")
                .split(/\r?\n/)
                .map((line) => line.trim())
                .filter(Boolean),
              before: completionBefore!,
              after: completionAfter!,
              general: completionGeneral!
            }
          }
        : {};
    const write = id
      ? await client
          .from("serviceVisitType")
          .update({
            ...type,
            ...signatureRule,
            ...completionRule,
            updatedBy: ctx.auditUserId
          })
          .eq("id", id)
          .eq("companyId", ctx.company.id)
          .select("id")
          .single()
      : await client
          .from("serviceVisitType")
          .insert({
            ...type,
            ...signatureRule,
            ...completionRule,
            companyId: ctx.company.id,
            createdBy: ctx.auditUserId
          })
          .select("id")
          .single();
    if (isUniqueViolation(write.error)) {
      return ctx.error("conflict", "A type with this name already exists");
    }
    if (
      write.error &&
      /VISIT_TYPE_IN_USE|VISIT_ORDER_REQUIRED/.test(write.error.message)
    ) {
      return ctx.error(
        "rule",
        "Create another type to change the family of a used type"
      );
    }
    return unwrap(ctx, write);
  }
});

/** Internal request list for the service visits page. */
export const getCustomerVisitRequests = defineServiceFn({
  input: z.object({
    limit: z.number().int().min(1).max(100).default(100),
    after: z.string().min(1).nullable().optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    const keys = ["createdAt:desc", ctx.company.id];
    const cursor = decodeCursor(input.after ?? null);
    if (
      input.after &&
      (!cursor ||
        cursor.keys.length !== keys.length ||
        cursor.keys.some((key, i) => key !== keys[i]) ||
        cursor.values.length !== 1 ||
        typeof cursor.values[0] !== "string" ||
        !z.iso.datetime().safeParse(cursor.values[0]).success ||
        !cursor.id)
    ) {
      return ctx.error("validation", "Invalid request cursor");
    }
    const result = await service.listCustomerVisitRequestsForStaff(ctx, {
      limit: input.limit,
      cursor: cursor
        ? { createdAt: cursor.values[0] as string, id: cursor.id }
        : null,
      includeCount: !input.after
    });
    if (!result.ok)
      return ctx.error("forbidden", "Not authorized to view requests");
    const last = result.rows.at(-1);
    return {
      rows: result.rows,
      hasMore: result.hasMore,
      count: result.count,
      nextCursor:
        result.hasMore && last
          ? encodeCursor({ values: [last.createdAt], id: last.id, keys })
          : null
    };
  }
});

/** Internal employee triage; a request version and command key protect retries. */
export const getLegacyChangeDecisionAuthority = defineServiceFn({
  input: z.strictObject({}),
  permission: { "service.visits": "View" },
  async run(ctx) {
    const result = await service.legacyChangeAuthorizer(ctx);
    return { allowed: result.ok };
  }
});

export const triageCustomerVisitRequest = defineServiceFn({
  input: customerVisitRequestDecisionValidator,
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    let expectedRequestType: string | undefined;
    if (input.to !== "under_review") {
      const request = await sql<{
        requestType: string;
        legacyMapped: boolean;
      }>`SELECT r."requestType",
        EXISTS (SELECT 1 FROM "serviceVisitLegacyRequest" m WHERE m."requestId"=r.id AND m."companyId"=r."companyId") AS "legacyMapped"
        FROM "serviceVisitRequest" r WHERE r.id=${input.requestId} AND r."companyId"=${ctx.company.id}`.execute(
        ctx.asSystem.pg
      );
      expectedRequestType = request.rows[0]?.requestType;
      if (
        request.rows[0]?.legacyMapped &&
        ["cancellation", "reschedule"].includes(request.rows[0].requestType)
      ) {
        const authorized = await service.legacyChangeAuthorizer(ctx);
        if (!authorized.ok)
          return ctx.error(
            authorized.reason,
            "The change authorizer could not be verified"
          );
      }
    }
    const result = await service.decideCustomerVisitRequest(
      ctx,
      input,
      expectedRequestType
    );
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : "validation",
        "The request could not be updated"
      );
    return result;
  }
});

/** Approve a cancellation; the operation checks current booking version. */
export const approveCustomerVisitCancellation = defineServiceFn({
  input: approveCustomerCancellationValidator,
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    const mapping = await sql<{
      linked: boolean;
    }>`SELECT EXISTS (SELECT 1 FROM "serviceVisitLegacyRequest"
      WHERE "requestId"=${input.requestId} AND "companyId"=${ctx.company.id}) AS linked`.execute(
      ctx.asSystem.pg
    );
    if (mapping.rows[0]?.linked) {
      const authorized = await service.legacyChangeAuthorizer(ctx);
      if (!authorized.ok)
        return ctx.error(
          authorized.reason,
          "The change authorizer could not be verified"
        );
    }
    const result = await service.approveCustomerCancellation(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "notFound"
            ? "notFound"
            : result.reason === "conflict"
              ? "conflict"
              : "rule",
        "The cancellation could not be approved"
      );
    return result;
  }
});

/** Resolve a request's proposed site to a customer-owned location. */
export const resolveVisitRequestLocation = defineServiceFn({
  input: resolveCustomerVisitRequestSiteValidator,
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    const result = await service.resolveCustomerVisitRequestSite(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : "validation",
        "The request location could not be updated"
      );
    return result;
  }
});

/** Convert a request using reconciled resources and Carbon's approval rules. */
export const convertCustomerVisitRequest = defineServiceFn({
  input: acceptCustomerVisitRequestValidator,
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    const result = await service.acceptCustomerVisitRequest(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : "validation",
        "The request could not be converted"
      );
    return result;
  }
});

/** Resolve a reschedule request using a versioned booking and configured slot. */
export const rescheduleCustomerVisit = defineServiceFn({
  input: rescheduleCustomerVisitRequestValidator,
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    const authorized = await service.legacyChangeAuthorizer(ctx);
    if (!authorized.ok)
      return ctx.error(
        authorized.reason,
        "The change authorizer could not be verified"
      );
    const result = await service.rescheduleCustomerVisitRequest(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "notFound"
            ? "notFound"
            : result.reason === "conflict"
              ? "conflict"
              : "validation",
        "The reschedule could not be completed"
      );
    return result;
  }
});

/** Office reschedule with exact resources and a reconciled legacy booking. */
export const rescheduleLegacyOfficeVisit = defineServiceFn({
  input: service.officeRescheduleValidator.extend({
    serviceVisitId: z.string().min(1)
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, { serviceVisitId, ...input }) {
    const refused = await refuseUnlessOwned(ctx, "serviceVisit", {
      id: serviceVisitId
    });
    if (refused) return refused;
    const booking =
      await sql`SELECT id FROM "serviceVisitReservation" WHERE "companyId"=${ctx.company.id}
      AND "serviceVisitId"=${serviceVisitId} AND integration='legacy-citas' AND "externalId"=${input.bookingId}::uuid`.execute(
        ctx.asSystem.pg
      );
    if (booking.rows.length !== 1)
      return ctx.error("notFound", "Reservation not found");
    const legacy = getLegacyVisitClient();
    if (!legacy)
      return ctx.error("unavailable", "The staff source is unavailable");
    const result = await service.requestOfficeReschedule(ctx, legacy, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "unavailable"
            ? "unavailable"
            : result.reason === "conflict"
              ? "conflict"
              : "rule",
        "The reschedule request could not be created"
      );
    return result;
  }
});

/** Internal request detail, scoped to the caller's company. */
export const getCustomerVisitRequest = defineServiceFn({
  input: z.object({ requestId: z.string().min(1) }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    const result = await service.listCustomerVisitRequestsForStaff(ctx, {
      limit: 1,
      cursor: null,
      requestId: input.requestId
    });
    if (!result.ok)
      return ctx.error("forbidden", "Not authorized to view requests");
    const request = result.rows[0];
    if (!request) return ctx.error("notFound", "Request not found");
    return request;
  }
});

/** Company slot configuration and eligible, reconciled resource choices. */
export const getCustomerVisitRequestOptions = defineServiceFn({
  input: z.object({
    limit: z.number().int().min(1).max(100).default(100),
    after: z.string().min(1).nullable().optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    const result = await service.getCustomerVisitRequestOptions(ctx, {
      limit: input.limit,
      after: input.after ?? null
    });
    if (!result.ok)
      return ctx.error("forbidden", "Not authorized to view requests");
    return {
      configuration: result.configuration,
      resources: result.resources,
      nextCursor: result.nextCursor
    };
  }
});

/** Review queued customer notices; results are scoped to the current company. */
export const getServiceVisitDeliveryReviews = defineServiceFn({
  input: z.object({
    limit: z.number().int().min(1).max(100).default(100),
    cursor: z
      .object({
        createdAt: z.iso.datetime({ offset: true }),
        id: z.string().min(1)
      })
      .nullable()
      .default(null)
  }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    const result = await service.listServiceVisitDeliveryReview(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden" ? "forbidden" : "validation",
        "Unable to load the notice review queue"
      );
    return { rows: result.rows, nextCursor: result.nextCursor };
  }
});

/** Record an operator's finding for an uncertain delivery. This never sends. */
export const reviewServiceVisitDelivery = defineServiceFn({
  input: z.object({
    attemptId: z.string().trim().min(1),
    expectedVersion: z.number().int().nonnegative(),
    outcome: z.enum(["delivered", "not_sent"]),
    note: z.string().trim().min(1).max(2000)
  }),
  permission: { "service.visits": "Edit" },
  async run(ctx, input) {
    const result = await service.reviewServiceVisitDeliveryAttempt(ctx, input);
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : "validation",
        "Unable to record the review"
      );
    return { id: result.id, version: result.version };
  }
});

/** Existing locations owned by the request's customer. */
export const getCustomerVisitRequestLocations = defineServiceFn({
  input: z.object({
    requestId: z.string().min(1),
    limit: z.number().int().min(1).max(100).default(100),
    after: z.string().min(1).nullable().optional()
  }),
  permission: { "service.visits": "View" },
  async run(ctx, input) {
    const result = await service.listCustomerVisitRequestLocations(ctx, {
      ...input,
      after: input.after ?? null
    });
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden" ? "forbidden" : "notFound",
        "Request not found"
      );
    return { locations: result.locations, nextCursor: result.nextCursor };
  }
});

/** The legacy boundary constructs this actor only after verifying the token. */
export const submitLegacyCustomerVisitRequest = defineServiceFn({
  input: z.strictObject({
    actor: z.strictObject({
      ok: z.literal(true),
      companyId: z.string().min(1),
      customerId: z.string().min(1),
      userId: z.string().min(1),
      legacyCompanyId: z.uuid(),
      legacyClientId: z.uuid(),
      legacyUserId: z.uuid()
    }),
    request: legacyExternalCustomerVisitRequestValidator
  }),
  permission: "system",
  async run(ctx, { actor, request }) {
    if (ctx.actor.type !== "system" || actor.companyId !== ctx.company.id)
      return ctx.error("forbidden", "Not authorized");
    const result = await service.createLegacyCustomerVisitRequestFromSource(
      ctx.asSystem.pg,
      actor,
      request
    );
    if (!result.ok) {
      if (result.reason === "tooEarly")
        return ctx.error("rule", "CITA_ANTES_DEL_MINIMO");
      if (result.reason === "unavailable")
        return ctx.error("unavailable", "The request could not be reconciled");
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : "validation",
        "The request could not be submitted"
      );
    }
    return { id: result.id, idempotencyKey: result.idempotencyKey };
  }
});

/** The caller verifies the legacy bearer token immediately before this call. */
export const submitLegacyCustomerVisitChange = defineServiceFn({
  input: z.strictObject({
    actor: z.strictObject({
      ok: z.literal(true),
      companyId: z.string().min(1),
      customerId: z.string().min(1),
      userId: z.string().min(1),
      legacyCompanyId: z.uuid(),
      legacyClientId: z.uuid(),
      legacyUserId: z.uuid()
    }),
    request: legacyCustomerVisitChangeValidator
  }),
  permission: "system",
  async run(ctx, { actor, request }) {
    if (ctx.actor.type !== "system" || actor.companyId !== ctx.company.id)
      return ctx.error("forbidden", "Not authorized");
    const result = await service.createLegacyCustomerVisitChangeRequest(
      ctx.asSystem.pg,
      actor,
      request
    );
    if (!result.ok)
      return ctx.error(
        result.reason === "forbidden"
          ? "forbidden"
          : result.reason === "conflict"
            ? "conflict"
            : result.reason === "unavailable"
              ? "unavailable"
              : "validation",
        "The change request could not be submitted"
      );
    return { id: result.id, idempotencyKey: result.idempotencyKey };
  }
});
