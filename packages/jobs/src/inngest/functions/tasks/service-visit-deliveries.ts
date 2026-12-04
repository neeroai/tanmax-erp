// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { SERVICE_VISIT_DELIVERY_RECOVERY_SECONDS } from "@carbon/env";
import { getJobDatabaseClient } from "../../../db";
import { inngest } from "../../client";
import {
  recoverVisitDeliveryAttempts,
  visitDeliveryRecoverySeconds
} from "./service-visit-delivery-recovery";
import { stageServiceVisitDeliveries } from "./service-visit-delivery-stage";

/** Keep missing configuration visible without retrying or sending blindly. */
export const serviceVisitDeliveryReviewSweepFunction = inngest.createFunction(
  {
    id: "service-visit-delivery-review-sweep",
    retries: 1,
    concurrency: { limit: 1 }
  },
  { cron: "*/5 * * * *" },
  async ({ step }) => {
    const staged = await step.run("stage-blocked", () =>
      stageServiceVisitDeliveries(getJobDatabaseClient())
    );
    const seconds = visitDeliveryRecoverySeconds(
      SERVICE_VISIT_DELIVERY_RECOVERY_SECONDS
    );
    const recovered =
      seconds === null
        ? 0
        : await step.run("recover-interrupted", () =>
            recoverVisitDeliveryAttempts(getJobDatabaseClient(), seconds)
          );
    return { staged, recovered, recoveryConfigured: seconds !== null };
  }
);
