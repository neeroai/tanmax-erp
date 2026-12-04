// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { PostgrestError } from "@supabase/supabase-js";

type Page<T> = {
  data: T[] | null;
  count: number | null;
  error: PostgrestError | null;
};
type Query<T> = { range(start: number, end: number): PromiseLike<Page<T>> };

/** Refuse a partial assignment list even if PostgREST caps pages below the
 * requested size. All pages must report the same count and unique IDs. */
export async function readAssignmentPages<T extends { id: string }>(
  build: () => Query<T>
) {
  const rows: T[] = [];
  const ids = new Set<string>();
  let total: number | null = null;
  const incomplete = () => ({
    data: null,
    count: null,
    error: {
      name: "PostgrestError",
      code: "PGRST_PAGINATION_INCOMPLETE",
      message: "The service job assignments could not be read completely",
      details: "",
      hint: ""
    } as PostgrestError
  });
  for (let page = 0; page < 1_000; page++) {
    const result = await build().range(rows.length, rows.length + 999);
    if (result.error) return { data: null, count: null, error: result.error };
    if (
      !Array.isArray(result.data) ||
      typeof result.count !== "number" ||
      !Number.isSafeInteger(result.count) ||
      result.count < 0 ||
      result.count > 100_000 ||
      (total !== null && result.count !== total)
    )
      return incomplete();
    total = result.count;
    for (const row of result.data) {
      if (!row.id || ids.has(row.id)) return incomplete();
      ids.add(row.id);
      rows.push(row);
    }
    if (rows.length === total) return { data: rows, count: total, error: null };
    if (result.data.length === 0 || rows.length > total) return incomplete();
  }
  return incomplete();
}
