// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import {
  deleteWebhook,
  getWebhookSigningSecret,
  upsertWebhook
} from "./webhooks.server";

const fields = {
  name: "ERP events",
  table: "salesOrder",
  url: "https://example.com/hook",
  onInsert: true,
  onUpdate: false,
  onDelete: false,
  active: true
};

describe("getWebhookSigningSecret for an inbound integration", () => {
  it("returns the secret stored on the integration", async () => {
    await expect(
      getWebhookSigningSecret(null as never, "c1", "jira", {
        metadata: { webhookSecret: "s3cret" }
      })
    ).resolves.toBe("s3cret");
  });

  it("throws when none is stored, so the route refuses instead of skipping the signature", async () => {
    await expect(
      getWebhookSigningSecret(null as never, "c1", "jira", { metadata: {} })
    ).rejects.toThrow();
  });
});

describe("getWebhookSigningSecret for an outgoing webhook", () => {
  it("asks the vault function for that company's webhook", async () => {
    const calls: unknown[] = [];
    const client = {
      rpc: async (name: string, args: unknown) => {
        calls.push([name, args]);
        return { data: "whsec_abc", error: null };
      }
    } as unknown as SupabaseClient<Database>;
    await expect(getWebhookSigningSecret(client, "c1", "wh1")).resolves.toBe(
      "whsec_abc"
    );
    expect(calls).toEqual([
      ["get_webhook_signing_secret", { p_company_id: "c1", p_webhook_id: "wh1" }]
    ]);
  });

  it("throws on a vault error rather than answering no secret", async () => {
    const client = {
      rpc: async () => ({ data: null, error: { message: "down" } })
    } as unknown as SupabaseClient<Database>;
    await expect(getWebhookSigningSecret(client, "c1", "wh1")).rejects.toThrow();
  });
});

describe("upsertWebhook", () => {
  it("refuses a write without its company and writes nothing", async () => {
    let touched = false;
    const client = {
      from: () => {
        touched = true;
        return {};
      }
    } as unknown as SupabaseClient<Database>;
    const result = await upsertWebhook(client, fields);
    expect(result.error).not.toBeNull();
    expect(touched).toBe(false);
  });
});

describe("deleteWebhook", () => {
  it("deletes only in the caller's company", async () => {
    const filters: [string, string][] = [];
    const query: any = {
      delete: () => query,
      eq: (key: string, value: string) => {
        filters.push([key, value]);
        return query;
      },
      select: () => query,
      single: async () => ({ data: { id: "wh1" }, error: null })
    };
    const client = { from: () => query } as unknown as SupabaseClient<Database>;
    await deleteWebhook(client, "wh1", "company-a");
    expect(filters).toEqual([
      ["id", "wh1"],
      ["companyId", "company-a"]
    ]);
  });
});

