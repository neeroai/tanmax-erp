// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runServiceVisitCustomerEmail } from "./service-visit-delivery-claim";

/** Disabled until a worker is explicitly registered and publication is reconciled. */
export async function runPublishedServiceVisitAcknowledgment(
  db: Kysely<KyselyDatabase>,
  legacy: SupabaseClient,
  input: { companyId: string; attemptId: string; expectedVersion: number },
  deps: Parameters<typeof runServiceVisitCustomerEmail>[3]
) {
  return runServiceVisitCustomerEmail(db, legacy, input, deps);
}
