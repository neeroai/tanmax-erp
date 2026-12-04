// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.
import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * True when the email's domain is a VERIFIED claim of a company whose ACTIVE
 * SSO connection has requireSso set ("ssoDomain" + "ssoConnection"). A failed
 * read throws: the login must not proceed as if SSO were not required.
 */
export async function isSsoRequiredForEmail(
  client: SupabaseClient<Database>,
  email: string | null | undefined
): Promise<boolean> {
  const domain = (email ?? "").split("@")[1]?.trim().toLowerCase();
  if (!domain) return false;
  const claims = await client
    .from("ssoDomain")
    .select("companyId, connectionId")
    .eq("domain", domain)
    .eq("status", "verified");
  if (claims.error) throw new Error("Could not check whether SSO is required");
  for (const claim of claims.data ?? []) {
    const connection = await client
      .from("ssoConnection")
      .select("id")
      .eq("id", claim.connectionId)
      .eq("companyId", claim.companyId)
      .eq("active", true)
      .eq("requireSso", true)
      .maybeSingle();
    if (connection.error) {
      throw new Error("Could not check whether SSO is required");
    }
    if (connection.data) return true;
  }
  return false;
}
