// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { writeUnavailable } from "../_inert";

export const patchIntegrationState = writeUnavailable;
export const WEBHOOK_SIGNING_SECRET_KEY: string = "webhook-signing-secret-key";

// Call sites: settings.service.ts upsertCompanyIntegration / the healthcheck / the
// metadata update, the integrations.$id route (empty secret = keep the vaulted one),
// jobs email/company-email.ts, api+/webhook.{rillet,paperless-parts,linear,jira};
// AGPL schema: 20260817122916_integration-secret-vault (get/upsert_integration_secret,
// a flat {dotPath: value} bag merged by 20260911164732), the backfill map of
// 20260817132607 and 20261016051651 (onshape-v2).

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

/** The dot-paths of each integration's metadata that live in the vault, never in the column. */
export const SECRET_KEYS: Record<string, string[]> = {
  sae: ["webhookSigningSecret"],
  linear: ["apiKey"],
  resend: ["apiKey"],
  slack: ["access_token"],
  "paperless-parts": ["apiKey", "secretKey"],
  email: ["apiKey", "password"],
  jira: ["credentials.accessToken", "credentials.refreshToken"],
  onshape: ["credentials.accessToken", "credentials.refreshToken"],
  "onshape-v2": ["credentials.accessToken", "credentials.refreshToken"],
  xero: ["credentials.accessToken", "credentials.refreshToken"],
  quickbooks: ["credentials.accessToken", "credentials.refreshToken"],
  rillet: ["credentials.apiKey", "credentials.providerMetadata.webhookToken"],
  ramp: ["credentials.clientSecret"]
};

// An integration missing from the map is still never written in plaintext: any
// key with a secret's name, at the root or under `credentials`, is vaulted (the
// same names the backfill refused to leave behind).
const SECRET_NAME =
  /^(apiKey|api_key|access_token|accessToken|refreshToken|secretKey|password|webhookToken|token|secret|clientSecret)$/;

type Metadata = Record<string, unknown>;

const isObject = (value: unknown): value is Metadata =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function getPath(source: unknown, path: string): unknown {
  let node: unknown = source;
  for (const key of path.split(".")) {
    if (!isObject(node)) return undefined;
    node = node[key];
  }
  return node;
}

function writePath(target: Metadata, path: string, value: unknown) {
  const keys = path.split(".");
  let node = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {};
    node = node[key] as Metadata;
  }
  node[keys[keys.length - 1]!] = value;
}

function dropPath(target: Metadata, path: string) {
  const keys = path.split(".");
  let node: unknown = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node)) return;
    node = node[key];
  }
  if (isObject(node)) delete node[keys[keys.length - 1]!];
}

const clone = (metadata: unknown): Metadata =>
  isObject(metadata) ? (structuredClone(metadata) as Metadata) : {};

/** The secret dot-paths present in this metadata for the integration. */
export function secretPathsFor(
  integrationId: string,
  metadata: unknown
): string[] {
  const mapped = SECRET_KEYS[integrationId];
  if (mapped) return mapped;
  const found: string[] = [];
  const source = isObject(metadata) ? metadata : {};
  for (const key of Object.keys(source))
    if (SECRET_NAME.test(key)) found.push(key);
  const credentials = source.credentials;
  if (isObject(credentials)) {
    for (const key of Object.keys(credentials)) {
      if (SECRET_NAME.test(key)) found.push(`credentials.${key}`);
    }
  }
  return found;
}

/**
 * Split metadata into the plaintext `config` for the column and the `secrets`
 * bag for the vault. Every secret path leaves `config`; only a non-empty value
 * enters `secrets`, so a blank masked field keeps the vaulted value (the vault
 * merges the bag).
 */
export function splitSecrets(
  integrationId: string,
  metadata: unknown
): { config: Metadata; secrets: Record<string, unknown> } {
  const config = clone(metadata);
  const secrets: Record<string, unknown> = {};
  for (const path of secretPathsFor(integrationId, metadata)) {
    const value = getPath(config, path);
    if (value !== undefined && value !== null && value !== "")
      secrets[path] = value;
    dropPath(config, path);
  }
  return { config, secrets };
}

/**
 * The metadata with its vaulted secrets put back at their paths. `secretRef`
 * null: nothing is vaulted (a legacy row), the metadata is returned as is.
 * A failed vault read throws, so the caller fails closed instead of using an
 * integration with no credentials.
 */
export async function resolveIntegrationSecrets(
  client: SupabaseClient<Database>,
  companyId: string,
  integrationId: string,
  metadata: unknown,
  secretRef?: string | null
): Promise<Metadata> {
  const resolved = clone(metadata);
  if (secretRef === null) return resolved;
  const bag = await client.rpc("get_integration_secret", {
    p_company_id: companyId,
    p_integration_id: integrationId
  });
  if (bag.error) {
    throw new Error(
      `Could not read the ${integrationId} integration's secrets`
    );
  }
  if (!isObject(bag.data)) return resolved;
  for (const [path, value] of Object.entries(bag.data))
    writePath(resolved, path, value);
  return resolved;
}

/**
 * The webhook signing secret Carbon holds for an integration (the vault bag's
 * `webhookSigningSecret`), or null when none is configured. A failed vault
 * read, or an install with no vault reference, throws: the routes answer 500 then,
 * because "no secret" would let a delivery skip its signature check.
 */
export async function getWebhookSigningSecret(
  client: SupabaseClient<Database>,
  companyId: string,
  integrationId: string,
  integration: { metadata?: unknown; secretRef?: string | null } | null
): Promise<string | null> {
  if (!integration) return null;
  // Every installed integration has a vault reference (backfilled); none means
  // the vault cannot be read for it, which is not the same as "no secret".
  if (!integration.secretRef) {
    throw new Error(`The ${integrationId} integration has no vault reference`);
  }
  const bag = await client.rpc("get_integration_secret", {
    p_company_id: companyId,
    p_integration_id: integrationId
  });
  if (bag.error)
    throw new Error(
      `Could not read the ${integrationId} integration's secrets`
    );
  // A vault reference with nothing behind it is a lost secret, not "no secret".
  if (!isObject(bag.data))
    throw new Error(`The ${integrationId} integration's vault entry is empty`);
  const secret = (bag.data as Record<string, unknown>).webhookSigningSecret;
  return typeof secret === "string" && secret.length > 0 ? secret : null;
}
