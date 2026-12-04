// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { sql } from "kysely";

/** Find due holds for both initial visits and replacement visits. */
export async function findExpiredVisitHolds(db: Kysely<KyselyDatabase>) {
  const [result, incomplete] = await Promise.all([
    sql<{ id: string; companyId: string }>`
      SELECT r.id, r."companyId" FROM "serviceVisitReservation" r
      JOIN "serviceVisit" v ON v.id = r."serviceVisitId" AND v."companyId" = r."companyId" AND v.status = 'Pending'
      JOIN "approvalRequest" a ON a."documentId" = v.id AND a."companyId" = v."companyId"
        AND a."documentType" = 'serviceVisit' AND a.status = 'Pending'
      JOIN "serviceVisitRequest" q ON q."resultVisitId" = v.id AND q."companyId" = v."companyId"
        AND q."requestType" IN ('initial', 'reschedule')
      WHERE r.status = 'tentative' AND r."holdExpiresAt" <= now()
      ORDER BY r."holdExpiresAt", r.id LIMIT 100`.execute(db),
    sql<{ exists: boolean }>`SELECT EXISTS (
      SELECT 1 FROM "serviceVisitReservation" r
      WHERE r.status = 'tentative' AND r."holdExpiresAt" <= now()
        AND NOT EXISTS (
          SELECT 1 FROM "serviceVisit" v
          JOIN "approvalRequest" a ON a."documentId" = v.id AND a."companyId" = v."companyId"
            AND a."documentType" = 'serviceVisit' AND a.status = 'Pending'
          JOIN "serviceVisitRequest" q ON q."resultVisitId" = v.id AND q."companyId" = v."companyId"
            AND q."requestType" IN ('initial', 'reschedule')
          WHERE v.id = r."serviceVisitId" AND v."companyId" = r."companyId" AND v.status = 'Pending'
        )
    ) AS exists`.execute(db)
  ]);
  return { due: result.rows, incomplete: incomplete.rows[0]?.exists ?? false };
}
