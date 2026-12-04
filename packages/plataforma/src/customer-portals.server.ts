// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call sites: x+/sales+/customer-portals.new / .$id / .delete.$id; a portal is an
// `externalLink` row with documentType "Customer" (shared.service.ts getCustomerPortals).
// Tanmax has no plans: no entitlement gate.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

type Client = SupabaseClient<Database>;
type Result = {
  data: { id: string } | null;
  error: { message: string; [key: string]: any } | null;
};

/** Create a customer portal, or replace one of this company (a null expiry never expires). */
export async function upsertCustomerPortal(
  client: Client,
  companyId: string,
  portal: {
    id?: string;
    documentType: "Customer";
    documentId: string;
    customerId: string;
    expiresAt?: string | null;
  }
): Promise<Result> {
  const { id, ...fields } = portal;
  const values = { ...fields, expiresAt: fields.expiresAt ?? null };
  const written = id
    ? await client
        .from("externalLink")
        .update(values)
        .eq("id", id)
        .eq("companyId", companyId)
        .eq("documentType", "Customer")
        .select("id")
        .maybeSingle()
    : await client
        .from("externalLink")
        .insert({ ...values, companyId })
        .select("id")
        .single();
  if (written.error) return { data: null, error: written.error };
  if (!written.data)
    return { data: null, error: { message: "Customer portal not found" } };
  return { data: written.data, error: null };
}

export async function deleteCustomerPortal(
  client: Client,
  id: string,
  companyId: string
): Promise<Result> {
  const deleted = await client
    .from("externalLink")
    .delete()
    .eq("id", id)
    .eq("companyId", companyId)
    .eq("documentType", "Customer")
    .select("id");
  if (deleted.error) return { data: null, error: deleted.error };
  if (!deleted.data?.length)
    return { data: null, error: { message: "Customer portal not found" } };
  return { data: { id }, error: null };
}
