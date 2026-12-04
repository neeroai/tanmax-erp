// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { PoolClient } from "pg";

export const IMMUTABLE_VISIT_HISTORY_TABLES = [
  "serviceVisitChecklistEvent",
  "serviceVisitChecklistMark",
  "serviceVisitHistoricalPolicyReconciliation",
  "serviceVisitLegacyDraftWorksite",
  "serviceVisitLegacyRequestWorksite",
  "serviceVisitLegacyWorksiteResolution",
  "serviceVisitRequestDeliveryEnvelope",
  "serviceVisitRequestNoticeSnapshot",
  "serviceVisitRequestAttachmentSeal",
  "serviceVisitSourceAttachment",
  "serviceVisitSourceAttachmentCopy"
] as const;

/** Reset immutable bridge history only for this company's dataset replacement. */
export async function deleteDatasetVisitHistory(
  client: PoolClient,
  companyId: string,
  table: (typeof IMMUTABLE_VISIT_HISTORY_TABLES)[number]
): Promise<void> {
  if (!IMMUTABLE_VISIT_HISTORY_TABLES.includes(table)) {
    throw new Error("Invalid visit worksite history table");
  }
  await client.query("SAVEPOINT dataset_visit_worksite_delete");
  try {
    const prior = await client.query<{ value: string | null }>(
      "SELECT current_setting('app.backup_load', true) AS value"
    );
    await client.query("SELECT set_config('app.backup_load', 'on', true)");
    // The table is selected from the fixed allowlist above, never user input.
    await client.query(`DELETE FROM "${table}" WHERE "companyId" = $1`, [
      companyId
    ]);
    await client.query("SELECT set_config('app.backup_load', $1, true)", [
      prior.rows[0]?.value ?? ""
    ]);
    await client.query("RELEASE SAVEPOINT dataset_visit_worksite_delete");
  } catch (error) {
    await client.query("ROLLBACK TO SAVEPOINT dataset_visit_worksite_delete");
    await client.query("RELEASE SAVEPOINT dataset_visit_worksite_delete");
    throw error;
  }
}
