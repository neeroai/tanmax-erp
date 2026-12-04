// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

export type AuditLogEntry = {
  tableName: string;
  entityType: string;
  entityId: string;
  recordId?: string | null;
  operation: string;
  actorId: string | null;
  diff?: unknown;
  metadata?: unknown;
  createdAt?: string;
  [key: string]: any;
};

/** Appends entries through insert_audit_log_batch (service role). A failed write throws. */
export async function insertAuditLogEntries(
  client: SupabaseClient<Database>,
  companyId: string,
  entries: AuditLogEntry[]
): Promise<number> {
  if (entries.length === 0) return 0;
  const written = await client.rpc("insert_audit_log_batch", {
    p_company_id: companyId,
    p_entries: entries.map((entry) => ({
      ...entry,
      actorId: entry.actorId ?? "system"
    })) as any
  });
  if (written.error) {
    throw new Error(`Audit log write failed: ${written.error.message}`);
  }
  return written.data ?? 0;
}

/** Whether the company has audit logging on (company.auditLogEnabled). */
export async function isAuditLogEnabled(
  client: SupabaseClient<Database>,
  companyId: string
): Promise<boolean> {
  const company = await client
    .from("company")
    .select("auditLogEnabled")
    .eq("id", companyId)
    .maybeSingle();
  if (company.error) throw new Error("Could not read the audit log setting");
  return company.data?.auditLogEnabled === true;
}

/** Ensure each configured table has one active audit subscription for this company. */
export async function syncAuditSubscriptions(
  client: SupabaseClient<Database>,
  companyId: string
): Promise<void> {
  const { getAuditableTableNames } =
    await import("@carbon/database/audit.config");
  const existing = await client
    .from("eventSystemSubscription")
    .select("name, table, active, operations")
    .eq("companyId", companyId)
    .eq("handlerType", "AUDIT");
  if (existing.error)
    throw new Error(
      `Could not read audit subscriptions: ${existing.error.message}`
    );
  const operations = ["INSERT", "UPDATE", "DELETE"];
  const missing = getAuditableTableNames().filter(
    (table) =>
      !(existing.data ?? []).some(
        (row) =>
          row.table === table &&
          row.active &&
          operations.every((op) => row.operations.includes(op))
      )
  );
  const results = await Promise.all(
    missing.map((table) =>
      client.rpc("create_event_system_subscription", {
        p_name:
          (existing.data ?? []).find((row) => row.table === table)?.name ??
          `audit-${table}`,
        p_table: table,
        p_company_id: companyId,
        p_operations: operations,
        p_handler_type: "AUDIT"
      })
    )
  );
  const failed = results.find((result) => result.error);
  if (failed?.error)
    throw new Error(
      `Could not sync audit subscriptions: ${failed.error.message}`
    );
}

export async function enableAuditLog(
  client: SupabaseClient<Database>,
  companyId: string
): Promise<void> {
  const created = await client.rpc("create_audit_log_table", {
    p_company_id: companyId
  });
  if (created.error)
    throw new Error(`Could not create audit log: ${created.error.message}`);
  await syncAuditSubscriptions(client, companyId);
  const updated = await client
    .from("company")
    .update({ auditLogEnabled: true })
    .eq("id", companyId)
    .select("id")
    .maybeSingle();
  if (updated.error || !updated.data)
    throw new Error("Could not enable audit logging for company");
}

export async function disableAuditLog(
  client: SupabaseClient<Database>,
  companyId: string
): Promise<void> {
  const updated = await client
    .from("company")
    .update({ auditLogEnabled: false })
    .eq("id", companyId)
    .select("id")
    .maybeSingle();
  if (updated.error || !updated.data)
    throw new Error("Could not disable audit logging for company");
  // Stop queuing audit events too: the audit job reads the flag only when it
  // runs, so an active subscription would keep queuing while the log is off.
  // Enabling again re-activates them (syncAuditSubscriptions upserts `active`).
  const paused = await client
    .from("eventSystemSubscription")
    .update({ active: false })
    .eq("companyId", companyId)
    .eq("handlerType", "AUDIT");
  if (paused.error)
    throw new Error(
      `Could not pause audit subscriptions: ${paused.error.message}`
    );
}

export async function getEntityAuditLog(
  client: SupabaseClient<Database>,
  companyId: string,
  entityType: string,
  entityId: string,
  options: { limit?: number; offset?: number; recordId?: string } = {}
) {
  const result = await client.rpc("get_entity_audit_log", {
    p_company_id: companyId,
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_limit: options.limit,
    p_offset: options.offset,
    p_record_id: options.recordId
  });
  if (result.error)
    throw new Error(`Could not read entity audit log: ${result.error.message}`);
  return result.data ?? [];
}

export async function getGlobalAuditLog(
  client: SupabaseClient<Database>,
  companyId: string,
  filters: import("@carbon/database/audit.types").AuditLogFilters = {}
) {
  const result = await client.rpc("get_audit_log", {
    p_company_id: companyId,
    p_entity_type: filters.entityType,
    p_actor_id: filters.actorId,
    p_operation: filters.operation,
    p_start_date: filters.startDate,
    p_end_date: filters.endDate,
    p_search: filters.search,
    p_limit: filters.limit,
    p_offset: filters.offset
  });
  if (result.error)
    throw new Error(`Could not read audit log: ${result.error.message}`);
  const rows = result.data ?? [];
  return {
    data: rows.map(({ totalCount, ...row }) => ({
      ...row,
      companyId
    })) as unknown as import("@carbon/database/audit.types").AuditLogEntry[],
    count: Number(rows[0]?.totalCount ?? 0)
  };
}

export async function getAuditLogArchives(
  client: SupabaseClient<Database>,
  companyId: string
) {
  const result = await client
    .from("auditLogArchive")
    .select("*")
    .eq("companyId", companyId)
    .order("startDate", { ascending: false });
  if (result.error)
    throw new Error(`Could not read audit archives: ${result.error.message}`);
  return result.data ?? [];
}

export async function getArchiveDownloadUrl(
  client: SupabaseClient<Database>,
  archiveId: string,
  companyId: string
): Promise<string> {
  const archive = await client
    .from("auditLogArchive")
    .select("archivePath")
    .eq("id", archiveId)
    .eq("companyId", companyId)
    .maybeSingle();
  if (archive.error || !archive.data)
    throw new Error("Audit archive not found for company");
  // deuda: copy of getCompanyPrivateBucket (@carbon/files), which the archive job
  // writes with; exit: add @carbon/files to @tanmax/plataforma and import it.
  const bucket = companyId
    .trim()
    .replace(/[\\/]+/g, "-")
    .replace(/^[-/]+|[-/]+$/g, "");
  if (
    !bucket ||
    !archive.data.archivePath.startsWith(`${companyId}/audit-logs/`)
  )
    throw new Error("Invalid audit archive path");
  const result = await client.storage
    .from(bucket)
    .createSignedUrl(archive.data.archivePath, 3600);
  if (result.error || !result.data?.signedUrl)
    throw new Error("Could not sign audit archive URL");
  return result.data.signedUrl;
}
