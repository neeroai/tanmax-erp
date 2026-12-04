// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: the executive owns the quantity (COT-B6). A typed quantity is
// recorded in the line's customFields, the other fields kept.

export const CANTIDAD_OVERRIDE = "override";

type CustomFields = Record<string, unknown>;

export function withCantidadOrigen(
  current: unknown,
  entry: { by: string; at: string }
): CustomFields {
  const base =
    current && typeof current === "object" && !Array.isArray(current)
      ? (current as CustomFields)
      : {};
  return {
    ...base,
    cantidadOrigen: CANTIDAD_OVERRIDE,
    cantidadPor: entry.by,
    cantidadEn: entry.at
  };
}
