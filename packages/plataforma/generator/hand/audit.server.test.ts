// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@carbon/database";
import {
  disableAuditLog,
  enableAuditLog,
  getArchiveDownloadUrl
} from "./audit.server";

describe("getArchiveDownloadUrl", () => {
  it("refuses an archive belonging to another company without signing it", async () => {
    const rows = [{ id: "archive-a", companyId: "company-a", archivePath: "company-a/audit-logs/a.gz" }];
    const filters: Record<string, string> = {};
    const query = {
      select: () => query,
      eq: (key: string, value: string) => { filters[key] = value; return query; },
      maybeSingle: async () => ({ data: rows.find((row) => row.id === filters.id && row.companyId === filters.companyId) ?? null, error: null })
    };
    const sign = vi.fn();
    const client = { from: () => query, storage: { from: sign } } as unknown as SupabaseClient<Database>;
    await expect(getArchiveDownloadUrl(client, "archive-a", "company-b")).rejects.toThrow();
    expect(sign).not.toHaveBeenCalled();
  });
});

/** A client whose company update matches the given rows; records what it was asked. */
function companyClient(matched: { id: string }[]) {
  const calls: {
    update?: unknown;
    updates: unknown[];
    filters: Record<string, string>;
    rpc: string[];
  } = { updates: [], filters: {}, rpc: [] };
  const query = {
    update: (values: unknown) => {
      calls.update = values;
      calls.updates.push(values);
      return query;
    },
    select: () => query,
    eq: (key: string, value: string) => {
      calls.filters[key] = value;
      return query;
    },
    maybeSingle: async () => ({ data: matched[0] ?? null, error: null })
  };
  const client = {
    from: () => query,
    rpc: async (name: string) => {
      calls.rpc.push(name);
      return { data: [], error: null };
    }
  } as unknown as SupabaseClient<Database>;
  return { client, calls };
}

describe("disableAuditLog", () => {
  it("turns the flag off for that company only", async () => {
    const { client, calls } = companyClient([{ id: "company-a" }]);
    await disableAuditLog(client, "company-a");
    expect(calls.updates).toEqual([
      { auditLogEnabled: false },
      { active: false }
    ]);
    expect(calls.filters).toEqual({
      id: "company-a",
      companyId: "company-a",
      handlerType: "AUDIT"
    });
  });

  it("fails when no company row changed instead of reporting success", async () => {
    const { client } = companyClient([]);
    await expect(disableAuditLog(client, "company-a")).rejects.toThrow();
  });
});

describe("enableAuditLog", () => {
  it("creates the company's audit table before turning the flag on", async () => {
    const { client, calls } = companyClient([{ id: "company-a" }]);
    await enableAuditLog(client, "company-a");
    expect(calls.rpc[0]).toBe("create_audit_log_table");
    expect(calls.update).toEqual({ auditLogEnabled: true });
  });
});
