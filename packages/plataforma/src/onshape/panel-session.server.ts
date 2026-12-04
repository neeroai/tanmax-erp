// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax replacement written from AGPL call sites only.

import { returnEmptyArray, returnNull, writeUnavailable } from "../_inert";

export const panelCompanyChoices = returnEmptyArray;
export const deletePanelSession = writeUnavailable;
export const panelSessionTokenFromRequest = returnNull;
export const switchPanelSessionCompany = writeUnavailable;
export const createPanelSession = writeUnavailable;

import type { Database } from "@carbon/database";
import type { SupabaseClient } from "@supabase/supabase-js";

export function authorizePanel(..._args: any[]): Promise<{
  client: SupabaseClient<Database>;
  companyId: string;
  userId: string;
  [key: string]: any;
}> {
  return Promise.reject(new Error("No disponible en Tanmax v1"));
}
