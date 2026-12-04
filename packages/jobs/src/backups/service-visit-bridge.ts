// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

/** Bridge UUIDs and reconciled personnel belong to the source company.
 * A foreign restore/reseed must not turn them into the importing user's
 * identities; an explicit reconciliation workflow is required first. */
export function assertNoForeignServiceVisitBridge(
  backup: {
    manifest: { tables: Array<{ name: string; rows: number }> };
    data: Record<string, unknown[]>;
  },
  remap: boolean
): void {
  // Replica-mode restore disables the trigger that serializes this shared UUID
  // namespace, so reject a conflicting backup before the destination is wiped.
  const locations = backup.data.serviceVisitLegacyLocation ?? [];
  const drafts = backup.data.serviceVisitLegacyDraftWorksite ?? [];
  const identity = (row: unknown): string => {
    if (
      !row ||
      typeof row !== "object" ||
      !("companyId" in row) ||
      !("externalId" in row) ||
      typeof row.companyId !== "string" ||
      typeof row.externalId !== "string"
    ) {
      throw new Error("A visit worksite backup has an invalid public identity");
    }
    return JSON.stringify([row.companyId, row.externalId.toLowerCase()]);
  };
  const resolved = new Set(locations.map(identity));
  if (drafts.some((row) => resolved.has(identity(row)))) {
    throw new Error(
      "A visit worksite UUID is shared by a draft and a resolved location"
    );
  }
  if (!remap) return;
  const isBridge = (name: string) =>
    name.startsWith("serviceVisitLegacy") ||
    name.startsWith("serviceVisitConfirmation") ||
    name.startsWith("serviceVisitRequest") ||
    name.startsWith("serviceVisitReservation") ||
    name.startsWith("serviceVisitSourceAttachment") ||
    name === "serviceVisitEmailPublication" ||
    name === "serviceVisitHistoricalPolicyReconciliation" ||
    name === "serviceVisitResource" ||
    name.startsWith("serviceSae");
  const containsRows =
    backup.manifest.tables.some(
      (table) => isBridge(table.name) && table.rows > 0
    ) ||
    Object.entries(backup.data).some(
      ([name, rows]) => isBridge(name) && rows.length > 0
    );
  if (containsRows)
    throw new Error(
      "A foreign backup with service visit bridge data requires explicit reconciliation"
    );
}
