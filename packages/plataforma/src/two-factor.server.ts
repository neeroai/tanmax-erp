// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

// Call site: settings.server.ts updateSecuritySettings (it reads the previous value and
// sends the announcement); schema: 20260816103045_require-mfa-setting (companySettings.requireMfa).
// Tanmax has no plans: requiring two-factor is never an entitlement refusal.

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Store whether the company requires two-factor authentication. */
export async function updateRequireMfaSetting(
  client: SupabaseClient<Database>,
  companyId: string,
  requireMfa: boolean
): Promise<{
  data: { id: string } | null;
  error: { message: string; [key: string]: any } | null;
}> {
  const updated = await client
    .from("companySettings")
    .update({ requireMfa })
    .eq("id", companyId)
    .select("id")
    .maybeSingle();
  if (updated.error) return { data: null, error: updated.error };
  if (!updated.data)
    return { data: null, error: { message: "Company settings not found" } };
  return { data: updated.data, error: null };
}
