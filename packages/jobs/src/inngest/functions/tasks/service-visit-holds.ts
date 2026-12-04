// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { sql } from "kysely";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import { findExpiredVisitHolds } from "./service-visit-holds-query";

/** The database owns the lock protocol and commits expiry with its outbox. */
export const serviceVisitHoldExpireFunction = inngest.createFunction(
  {
    id: "service-visit-hold-expire",
    retries: 3,
    concurrency: { limit: 1, key: "event.data.companyId" }
  },
  { event: "carbon/service-visit-hold-expire" },
  async ({ event, step, logger }) => {
    const outcome = await step.run("expire", async () => {
      const result = await sql<{
        status: string;
      }>`SELECT service_visit_expire_hold(
        ${event.data.companyId}, ${event.data.reservationId}) AS status`.execute(
        getJobDatabaseClient()
      );
      if (!result.rows[0])
        throw new Error("Reservation expiry returned no result");
      return result.rows[0].status;
    });
    if (outcome === "unreconciled") {
      logger.error("A due service visit hold has no reconciled request", {
        companyId: event.data.companyId,
        reservationId: event.data.reservationId
      });
    }
    return { status: outcome };
  }
);

/** Re-wake lost or failed expiry events without assuming a prior send worked. */
export const serviceVisitHoldSweepFunction = inngest.createFunction(
  { id: "service-visit-hold-sweep", retries: 1, concurrency: { limit: 1 } },
  { cron: "* * * * *" },
  async ({ step, logger }) => {
    const pending = await step.run("find", async () => {
      return findExpiredVisitHolds(getJobDatabaseClient());
    });
    if (pending.incomplete)
      logger.error(
        "Some due service visit holds lack a pending approval or reconciled request"
      );
    if (pending.due.length) {
      await step.sendEvent(
        "expire-due",
        pending.due.map((reservation) => ({
          name: "carbon/service-visit-hold-expire" as const,
          data: {
            companyId: reservation.companyId,
            reservationId: reservation.id
          }
        }))
      );
    }
    return { submitted: pending.due.length, incomplete: pending.incomplete };
  }
);
