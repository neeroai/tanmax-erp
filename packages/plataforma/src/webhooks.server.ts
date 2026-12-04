// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: (x+/settings+/webhooks.*,
// jobs events/webhook.ts, api+/webhook.{jira,linear,sense}) and the AGPL schema
// (20260807234512_webhooks-via-event-system, 20261017030352_webhook-signing-secrets).
// The webhook row's interceptor (`sync_webhook_subscription`) keeps its event
// subscription in step, so these writes touch the row only.

import type { Database } from "@carbon/database";
import type { KyselyDatabase } from "@carbon/database/client";
import { datetime } from "@carbon/utils";
import type { SupabaseClient } from "@supabase/supabase-js";
import { type Kysely, sql } from "kysely";

type Client = SupabaseClient<Database>;
type Db = Kysely<KyselyDatabase>;
type SecretResult =
  | { data: string; error: null }
  | { data: null; error: { message: string } };

export type WebhookInput = {
  id?: string;
  name: string;
  table: string;
  url: string;
  onInsert: boolean;
  onUpdate: boolean;
  onDelete: boolean;
  active: boolean;
  companyId?: string;
  createdBy?: string;
};

/** Create a webhook (with `createdBy`) or update one by id, in the caller's company and as the caller (RLS). */
export async function upsertWebhook(client: Client, input: WebhookInput) {
  const { id, companyId, createdBy, ...fields } = input;
  if (!companyId) {
    return {
      data: null,
      error: { message: "A webhook write needs its company" }
    };
  }
  if (id) {
    // The company the caller acts in, not RLS alone: RLS admits every company
    // where the caller holds the permission (judge, #724).
    return client
      .from("webhook")
      .update({ ...fields, updatedAt: datetime.timestamp() })
      .eq("id", id)
      .eq("companyId", companyId)
      .select("id")
      .single();
  }
  if (!createdBy) {
    return {
      data: null,
      error: { message: "A new webhook needs its creator" }
    };
  }
  return client
    .from("webhook")
    .insert({ ...fields, companyId, createdBy })
    .select("id")
    .single();
}

/**
 * Delete a webhook as the caller (RLS scopes it to their company); its
 * subscription goes with it. The vault secret stays: `get_webhook_signing_secret`
 * answers NULL once the row is gone, and webhook ids are never reused.
 */
export async function deleteWebhook(
  client: Client,
  id: string,
  companyId: string
) {
  return client
    .from("webhook")
    .delete()
    .eq("id", id)
    .eq("companyId", companyId)
    .select("id")
    .single();
}

async function secretCall(
  pg: Db,
  fn: "get_webhook_signing_secret" | "rotate_webhook_signing_secret",
  args: { companyId: string; webhookId: string }
): Promise<SecretResult> {
  const query =
    fn === "get_webhook_signing_secret"
      ? sql<{
          secret: string | null;
        }>`SELECT public.get_webhook_signing_secret(${args.companyId}, ${args.webhookId}) AS secret`
      : sql<{
          secret: string | null;
        }>`SELECT public.rotate_webhook_signing_secret(${args.companyId}, ${args.webhookId}) AS secret`;
  const { rows } = await query.execute(pg);
  const secret = rows[0]?.secret ?? null;
  return secret
    ? { data: secret, error: null }
    : { data: null, error: { message: "Webhook not found" } };
}

/** The webhook's signing secret, created on first read. Server connection only. */
export async function revealWebhookSigningSecret(
  _client: Client,
  pg: Db,
  args: { companyId: string; webhookId: string }
): Promise<SecretResult> {
  return secretCall(pg, "get_webhook_signing_secret", args);
}

/** A new signing secret for the webhook; the old one stops verifying at once. */
export async function rotateWebhookSigningSecret(
  _client: Client,
  pg: Db,
  args: { companyId: string; webhookId: string }
): Promise<SecretResult> {
  return secretCall(pg, "rotate_webhook_signing_secret", args);
}

/**
 * The secret that signs a delivery: an outgoing webhook's (`webhookId`), or an
 * inbound integration's (`provider` plus the integration row). An inbound
 * integration without a stored secret throws, so its route fails closed rather
 * than taking the absence as "skip the signature check".
 */
export async function getWebhookSigningSecret(
  db: Db | Client,
  companyId: string,
  webhookIdOrProvider: string,
  integration?: { metadata?: unknown } | null
): Promise<string | null> {
  if (integration !== undefined) {
    const metadata = (integration?.metadata ?? {}) as Record<string, unknown>;
    const secret = metadata.webhookSecret ?? metadata.signingSecret;
    if (typeof secret === "string" && secret.length > 0) return secret;
    throw new Error(
      `No signing secret stored for the ${webhookIdOrProvider} integration`
    );
  }
  if ("rpc" in db) {
    const { data, error } = await db.rpc("get_webhook_signing_secret", {
      p_company_id: companyId,
      p_webhook_id: webhookIdOrProvider
    });
    if (error)
      throw new Error(
        `Could not read the webhook signing secret: ${error.message}`
      );
    return data ?? null;
  }
  const result = await secretCall(db, "get_webhook_signing_secret", {
    companyId,
    webhookId: webhookIdOrProvider
  });
  return result.data;
}
