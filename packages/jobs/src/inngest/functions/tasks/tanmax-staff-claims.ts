// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { clearClaims } from "@carbon/auth/users.server";
import { inngest } from "../../client";

// Tanmax (PLA-E17): public.backoffice_users decides who is an ERP user, and its
// trigger (migration 20261128054622_tanmax-staff-provisioning) sends this event
// after every access change. SQL cannot reach the Redis claims cache, so without
// it a revoked person kept their cached claims for up to an hour.
export const tanmaxStaffClaimsFunction = inngest.createFunction(
  { id: "tanmax-staff-claims", retries: 3 },
  { event: "carbon/tanmax-staff.claims-changed" },
  async ({ event, step }) => {
    // The client is untyped: the payload is whatever the trigger sent.
    const sent: unknown[] = Array.isArray(event.data?.userIds)
      ? event.data.userIds
      : [];
    const userIds = [
      ...new Set(sent.filter((id): id is string => typeof id === "string"))
    ];
    if (userIds.length === 0) return { cleared: 0 };
    await step.run("clear-claims", () => clearClaims(userIds));
    // A request that read the old claims just before the change can write them
    // back after the first clear, and a Redis blip makes a clear a silent no-op
    // (@carbon/kv is fail-soft): clear once more after they have settled.
    await step.sleep("settle", "30s");
    await step.run("clear-claims-again", () => clearClaims(userIds));
    return { cleared: userIds.length };
  }
);
