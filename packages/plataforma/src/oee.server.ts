// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { posting } from "@carbon/api/postings.server";
import type { Database } from "@carbon/database";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import {
  endSensorMachineTime,
  lockWorkCenterDevice
} from "@carbon/database/machine-time";
import { getLogger } from "@carbon/logger";
import { datetime, isUniqueViolation } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { machineTimeRefusal, type OeeProvider } from "./oee";

const logger = getLogger("plataforma", "oee");

type Db = Kysely<KyselyDatabase>;
type Client = SupabaseClient<Database>;
type Outcome = { error: string | null };

/**
 * Providers whose HTTP client exists in this repo. None does: the Sense
 * adapter is commercial code. deuda: machine monitoring is off for Tanmax;
 * exit route: write a provider adapter from the vendor's public API, add its
 * id here and return it from getOeeProvider.
 */
export const OEE_PROVIDER_IDS: readonly string[] = [];

/** A refusal raised inside a transaction, so the transaction rolls back. */
class Refusal extends Error {}

const REFUSALS = {
  Done: "The operation is Done",
  Canceled: "The operation is Canceled",
  Locked: "Cannot modify a locked job. Reopen it first."
} as const;

export async function getOeeProvider(
  _client: Client,
  _companyId: string,
  integrationId: string
): Promise<
  | {
      data: { provider: OeeProvider; minimumStateSeconds: number };
      error: null;
    }
  | { data: null; error: string }
> {
  return {
    data: null,
    error: `No machine monitoring provider is available for ${integrationId}`
  };
}

/** The sweep's webhook repair: nothing to repair without a provider adapter. */
export async function repairOeeWebhook(
  _integration: string,
  _companyId: string
): Promise<boolean> {
  return false;
}

/**
 * Post ended Machine events to the GL (post-production-event). Batch events
 * are skipped, as the MES press does. Logs every failure and never throws, so
 * the caller's cursor still moves; operation finish and job completion post
 * what a failure left.
 */
export async function postEndedMachineEvents(
  db: Db,
  args: { companyId: string; userId: string; productionEventIds: string[] }
): Promise<void> {
  const ids = [...new Set(args.productionEventIds)];
  if (ids.length === 0) return;
  let postable: string[];
  try {
    const rows = await db
      .selectFrom("productionEvent")
      .select("id")
      .where("id", "in", ids)
      .where("companyId", "=", args.companyId)
      .where("jobOperationBatchId", "is", null)
      .execute();
    postable = rows.map((row) => row.id);
  } catch (error) {
    logger.error("Failed to read the ended machine events", {
      companyId: args.companyId,
      error
    });
    return;
  }
  for (const productionEventId of postable) {
    try {
      const posted = await posting(
        "post-production-event",
        { db, companyId: args.companyId, userId: args.userId },
        { productionEventId }
      );
      if (posted.error) {
        logger.error("Failed to post a machine event", {
          companyId: args.companyId,
          productionEventId,
          error: posted.error
        });
      } else if (posted.data.success === false) {
        logger.warning("A machine event was not posted", {
          companyId: args.companyId,
          productionEventId,
          reason: posted.data.reason
        });
      }
    } catch (error) {
      logger.error("Failed to post a machine event", {
        companyId: args.companyId,
        productionEventId,
        error
      });
    }
  }
}

/**
 * Give a stopped stretch of unattributed machine time to an operation: one
 * Machine event for the row's interval, and the row goes. The operation and
 * its job are re-checked under row locks; the event posts after commit.
 */
export async function assignUnattributedMachineTime(
  _client: Client,
  db: Db,
  args: {
    companyId: string;
    userId: string;
    unattributedMachineTimeId: string;
    jobOperationId: string;
  }
): Promise<Outcome & { data: { productionEventId: string } | null }> {
  let productionEventId: string;
  try {
    productionEventId = await db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom("unattributedMachineTime")
        .select(["id", "workCenterId", "startTime", "endTime"])
        .where("id", "=", args.unattributedMachineTimeId)
        .where("companyId", "=", args.companyId)
        .forUpdate()
        .executeTakeFirst();
      if (!row) throw new Refusal("Machine time not found");
      if (row.endTime === null)
        throw new Refusal("The machine is still running");

      const operation = await trx
        .selectFrom("jobOperation")
        .select(["id", "jobId", "status"])
        .where("id", "=", args.jobOperationId)
        .where("companyId", "=", args.companyId)
        .forUpdate()
        .executeTakeFirst();
      if (!operation) throw new Refusal("Operation not found");
      const job = await trx
        .selectFrom("job")
        .select(["id", "status"])
        .where("id", "=", operation.jobId)
        .where("companyId", "=", args.companyId)
        .forUpdate()
        .executeTakeFirst();
      if (!job) throw new Refusal("Job not found");
      const refusal = machineTimeRefusal(operation.status, job.status);
      if (refusal) throw new Refusal(REFUSALS[refusal]);

      const event = await trx
        .insertInto("productionEvent")
        .values({
          type: "Machine",
          jobOperationId: operation.id,
          workCenterId: row.workCenterId,
          startTime: row.startTime,
          endTime: row.endTime,
          employeeId: null,
          companyId: args.companyId,
          createdBy: args.userId
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      const removed = await trx
        .deleteFrom("unattributedMachineTime")
        .where("id", "=", row.id)
        .where("companyId", "=", args.companyId)
        .where("endTime", "is not", null)
        .returning("id")
        .executeTakeFirst();
      if (!removed) throw new Refusal("Machine time not found");
      return event.id;
    });
  } catch (error) {
    if (error instanceof Refusal) return { data: null, error: error.message };
    throw error;
  }
  await postEndedMachineEvents(db, {
    companyId: args.companyId,
    userId: args.userId,
    productionEventIds: [productionEventId]
  });
  return { data: { productionEventId }, error: null };
}

/** Drop a stopped row from the review queue. A running row stays. */
export async function dismissUnattributedMachineTime(
  _client: Client,
  db: Db,
  args: { companyId: string; unattributedMachineTimeId: string }
): Promise<Outcome> {
  const removed = await db
    .deleteFrom("unattributedMachineTime")
    .where("id", "=", args.unattributedMachineTimeId)
    .where("companyId", "=", args.companyId)
    .where("endTime", "is not", null)
    .returning("id")
    .executeTakeFirst();
  return removed
    ? { error: null }
    : { error: "Machine time not found, or the machine is still running" };
}

/**
 * Unmap a device. No later sync closes time on the work center it leaves, so
 * its sensor time there ends now, under the device lock; what ended posts
 * after commit. An operator's own open event stays open.
 */
export async function deleteWorkCenterDevice(
  _client: Client,
  db: Db,
  args: {
    companyId: string;
    userId: string;
    integration: string;
    externalDeviceId: string;
  }
): Promise<Outcome> {
  const endedEventIds = await db.transaction().execute(async (trx) => {
    const device = await trx
      .selectFrom("workCenterDevice")
      .select(["id", "workCenterId"])
      .where("integration", "=", args.integration)
      .where("externalDeviceId", "=", args.externalDeviceId)
      .where("companyId", "=", args.companyId)
      .forUpdate()
      .executeTakeFirst();
    if (!device) return [];
    const ended = await endSensorMachineTime(trx, {
      workCenterId: device.workCenterId,
      companyId: args.companyId,
      userId: args.userId,
      at: datetime.timestamp()
    });
    await trx
      .deleteFrom("workCenterDevice")
      .where("id", "=", device.id)
      .where("companyId", "=", args.companyId)
      .execute();
    return ended.endedEventIds;
  });
  await postEndedMachineEvents(db, {
    companyId: args.companyId,
    userId: args.userId,
    productionEventIds: endedEventIds
  });
  return { error: null };
}

/**
 * Map a device to a work center. A work center holds one device across every
 * provider. A remap ends the sensor time on the old work center and starts
 * the device again (new mapping time, no applied state).
 */
export async function upsertWorkCenterDevice(
  _client: Client,
  db: Db,
  args: {
    companyId: string;
    userId: string;
    integration: string;
    externalDeviceId: string;
    externalSiteId: string | null;
    siteTimezone: string | null;
    deviceName: string;
    workCenterId: string;
  }
): Promise<Outcome> {
  if (!OEE_PROVIDER_IDS.includes(args.integration)) {
    return { error: "This integration is not a machine monitoring provider" };
  }
  const integration = await db
    .selectFrom("companyIntegration")
    .select("id")
    .where("id", "=", args.integration)
    .where("companyId", "=", args.companyId)
    .where("active", "=", true)
    .executeTakeFirst();
  if (!integration) return { error: "The integration is not active" };
  const workCenter = await db
    .selectFrom("workCenter")
    .select("id")
    .where("id", "=", args.workCenterId)
    .where("companyId", "=", args.companyId)
    .executeTakeFirst();
  if (!workCenter) return { error: "Work center not found" };

  let endedEventIds: string[];
  try {
    endedEventIds = await db.transaction().execute(async (trx) => {
      const occupant = await lockWorkCenterDevice(trx, {
        workCenterId: args.workCenterId,
        companyId: args.companyId
      });
      const current = await trx
        .selectFrom("workCenterDevice")
        .select(["id", "workCenterId"])
        .where("integration", "=", args.integration)
        .where("externalDeviceId", "=", args.externalDeviceId)
        .where("companyId", "=", args.companyId)
        .forUpdate()
        .executeTakeFirst();
      if (occupant && occupant.id !== current?.id) {
        throw new Refusal("This work center already has a device");
      }
      const at = datetime.timestamp();
      if (current && current.workCenterId === args.workCenterId) {
        await trx
          .updateTable("workCenterDevice")
          .set({
            deviceName: args.deviceName,
            externalSiteId: args.externalSiteId,
            siteTimezone: args.siteTimezone,
            updatedBy: args.userId,
            updatedAt: at
          })
          .where("id", "=", current.id)
          .where("companyId", "=", args.companyId)
          .execute();
        return [];
      }
      let ended: string[] = [];
      if (current) {
        ended = (
          await endSensorMachineTime(trx, {
            workCenterId: current.workCenterId,
            companyId: args.companyId,
            userId: args.userId,
            at
          })
        ).endedEventIds;
        await trx
          .deleteFrom("workCenterDevice")
          .where("id", "=", current.id)
          .where("companyId", "=", args.companyId)
          .execute();
      }
      await trx
        .insertInto("workCenterDevice")
        .values({
          companyId: args.companyId,
          integration: args.integration,
          externalDeviceId: args.externalDeviceId,
          externalSiteId: args.externalSiteId,
          siteTimezone: args.siteTimezone,
          deviceName: args.deviceName,
          workCenterId: args.workCenterId,
          createdBy: args.userId
        })
        .execute();
      return ended;
    });
  } catch (error) {
    if (error instanceof Refusal) return { error: error.message };
    if (isUniqueViolation(error))
      return { error: "This work center already has a device" };
    throw error;
  }
  await postEndedMachineEvents(db, {
    companyId: args.companyId,
    userId: args.userId,
    productionEventIds: endedEventIds
  });
  return { error: null };
}
