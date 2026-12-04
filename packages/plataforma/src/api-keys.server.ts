// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: settings.server.ts createApiKey / updateApiKey / revokeApiKey,
// test/settings-operations.test.ts, and the AGPL schema (apiKey, permission.apiKeyId
// ON DELETE CASCADE). The caller drops the key's cached authentication with the
// returned `keyHash` (`bustApiKeyCache`, @carbon/auth): @carbon/auth imports this
// package, so importing it back would be a cycle.

import type { Database } from "@carbon/database";
import { type GrantInput, replaceGrants } from "@carbon/database/access-write";
import type { KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Kysely } from "kysely";
import { isCompanyAdmin } from "./permissions.server";

type Refusal = { category: string; message: string };

/** `error` in the shape `grantWriteRefusal` maps to the caller's error; `keyHash` once written. */
export type ApiKeyWriteResult = {
  error: Refusal | null;
  keyHash?: string;
};

type Actor = { type: string; userId?: string; createdBy?: string };

type KeyFields = {
  name: string;
  expiresAt?: string | null;
  /** Requests per minute; omitted keeps the stored limit. The caller passes it only on a single-tenant deployment. */
  rateLimit?: number;
};

type NewKey = KeyFields & { keyHash: string; keyPreview: string };

const refusal = (category: string, message: string): ApiKeyWriteResult => ({
  error: { category, message }
});

/**
 * Create a key (`key` without `id`, with its hash and preview) or update one,
 * and replace its grants, in one transaction. Only an Admin may write a key's
 * grants: they are stored without RLS, so an API Keys editor could otherwise
 * mint a key that holds more than they do.
 */
export async function saveApiKey(
  _client: SupabaseClient<Database>,
  pg: Kysely<KyselyDatabase>,
  args: {
    companyId: string;
    actor: Actor;
    actorId: string;
    key: (KeyFields & { id: string }) | NewKey;
    grants: readonly GrantInput[];
  }
): Promise<ApiKeyWriteResult> {
  const { companyId, actor, actorId, key, grants } = args;
  // A person, never a key acting for its creator: a key that may edit API Keys
  // would otherwise mint a key holding more than it does (judge, #724).
  const allowed =
    actor.type === "system" ||
    (actor.type === "user" &&
      (await isCompanyAdmin(pg, companyId, actor.userId)));
  if (!allowed) {
    return refusal("forbidden", "Only an Admin can set what an API key may do");
  }

  const saved = await pg.transaction().execute(async (tx) => {
    const fields = {
      name: key.name,
      expiresAt: key.expiresAt ?? null,
      ...(key.rateLimit !== undefined ? { rateLimit: key.rateLimit } : {})
    };
    const row =
      "id" in key
        ? await tx
            .updateTable("apiKey")
            .set({ ...fields, updatedBy: actorId })
            .where("id", "=", key.id)
            .where("companyId", "=", companyId)
            .returning(["id", "keyHash"])
            .executeTakeFirst()
        : await tx
            .insertInto("apiKey")
            .values({
              ...fields,
              companyId,
              keyHash: key.keyHash,
              keyPreview: key.keyPreview,
              createdBy: actorId
            })
            .returning(["id", "keyHash"])
            .executeTakeFirstOrThrow();
    if (!row) return null;
    await replaceGrants(tx, {
      companyId,
      subject: { apiKeyId: row.id },
      grants,
      userId: actorId
    });
    return row;
  });

  if (!saved) return refusal("notFound", "API key not found");
  return { error: null, keyHash: saved.keyHash };
}

/**
 * Delete the company's key as the system (the caller's RLS lets an editor
 * update a key, not delete it); its grants go with it. No row deleted is a
 * refusal, never success.
 */
export async function deleteApiKey(
  _client: SupabaseClient<Database>,
  pg: Kysely<KyselyDatabase>,
  args: { companyId: string; id: string }
): Promise<ApiKeyWriteResult> {
  const deleted = await pg
    .deleteFrom("apiKey")
    .where("id", "=", args.id)
    .where("companyId", "=", args.companyId)
    .returning("keyHash")
    .executeTakeFirst();
  if (!deleted) return refusal("notFound", "API key not found");
  return { error: null, keyHash: deleted.keyHash };
}
