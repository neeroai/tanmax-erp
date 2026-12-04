// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { sql } from "kysely";

/** Recovery is disabled unless a positive, explicitly configured age is valid. */
export function visitDeliveryRecoverySeconds(
  value: string | undefined
): number | null {
  if (!value || !/^[1-9][0-9]{0,9}$/.test(value)) return null;
  const seconds = Number(value);
  return Number.isSafeInteger(seconds) && seconds <= 2147483647
    ? seconds
    : null;
}

/**
 * A stale sender may have reached the provider. Never replay it: move it to
 * manual review in a guarded statement, so a late sender cannot overwrite it.
 */
export async function recoverVisitDeliveryAttempts(
  db: Kysely<KyselyDatabase>,
  seconds: number,
  companyId: string | null = null
): Promise<number> {
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 2147483647)
    return 0;
  const result = await sql<{ count: string }>`
    WITH due AS (
      SELECT id, "companyId" FROM "serviceVisitRequestDeliveryAttempt"
      WHERE status = 'attempting' AND "attemptedAt" <= now() - (${seconds} * interval '1 second')
        AND (${companyId}::text IS NULL OR "companyId" = ${companyId})
      ORDER BY "attemptedAt", id LIMIT 100 FOR UPDATE SKIP LOCKED
    ), recovered AS (
      UPDATE "serviceVisitRequestDeliveryAttempt" a
      SET status = 'uncertain', "reviewReason" = 'provider_outcome_unconfirmed',
        "completedAt" = now(), "updatedAt" = now(), version = a.version + 1
      FROM due WHERE a.id = due.id AND a."companyId" = due."companyId" AND a.status = 'attempting'
      RETURNING a.id
    ) SELECT count(*)::text AS count FROM recovered`.execute(db);
  return Number(result.rows[0]?.count ?? "0");
}
