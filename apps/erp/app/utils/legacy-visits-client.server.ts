// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import {
  LEGACY_VISITS_SUPABASE_SERVICE_ROLE_KEY,
  LEGACY_VISITS_SUPABASE_URL,
  NODE_ENV
} from "@carbon/env";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** One trusted legacy project per deployment; request fields never choose it. */
export function legacyVisitClient(
  origin: string | undefined,
  serviceRoleKey: string | undefined
): SupabaseClient | null {
  if (!origin || !serviceRoleKey) return null;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  // HTTP is reserved for an isolated local test/development source. Never
  // accept a request-controlled URL, credentials, query or fragment.
  if (
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.protocol !== "https:" &&
      !(
        (NODE_ENV === "test" || NODE_ENV === "development") &&
        parsed.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname)
      ))
  )
    return null;
  try {
    return createClient(origin, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
        detectSessionInUrl: false
      }
    });
  } catch {
    return null;
  }
}

/** Unconfigured or partially configured deployments never accept a token. */
export function getLegacyVisitClient(): SupabaseClient | null {
  return legacyVisitClient(
    LEGACY_VISITS_SUPABASE_URL,
    LEGACY_VISITS_SUPABASE_SERVICE_ROLE_KEY
  );
}
