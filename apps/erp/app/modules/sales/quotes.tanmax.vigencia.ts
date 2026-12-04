// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { fromDate, parseDate } from "@internationalized/date";
import {
  QUOTE_TIME_ZONE,
  QUOTE_VIGENCIA_DAYS,
  vigenciaHasta
} from "./quotes.tanmax.envio";

// Tanmax v1: «Vigente hasta» is a date the executive may set before sending
// (COT-C14); without one it is the approval plus 15 days.

/** The Mexico City date (YYYY-MM-DD) of an instant. */
export function mexicoDate(at: Date): string {
  return fromDate(at, QUOTE_TIME_ZONE).toString().slice(0, 10);
}

/** The vigencia a quote goes out with. A sent quote keeps the one it has. */
export function resolveVigencia(
  status: string | null,
  expirationDate: string | null | undefined,
  now: Date
): string {
  const set = expirationDate?.slice(0, 10);
  if (!set) return vigenciaHasta(now);
  if (status !== "Draft") return set;
  return set >= mexicoDate(now) ? set : vigenciaHasta(now);
}

/** Whether the executive may set this date: today or later, or none. */
export function validVigencia(
  value: string | null | undefined,
  now: Date
): boolean {
  if (!value) return true;
  try {
    return parseDate(value).toString() >= mexicoDate(now);
  } catch {
    return false;
  }
}

/** Whole days until the vigencia: 0 on the last one, negative once over. */
export function diasRestantes(
  expirationDate: string | null | undefined,
  today: string
): number | null {
  if (!expirationDate) return null;
  return parseDate(expirationDate.slice(0, 10)).compare(parseDate(today));
}

/** The PDF's validity note: the standard one for 15 days, else the date. */
export function notaDeVigencia(vigencia: string, approvedOn: string): string {
  if (diasRestantes(vigencia, approvedOn) === QUOTE_VIGENCIA_DAYS) {
    return `La vigencia de esta cotización es de ${QUOTE_VIGENCIA_DAYS} días.`;
  }
  const [year, month, day] = vigencia.slice(0, 10).split("-");
  return `Esta cotización es válida hasta el ${day}/${month}/${year}.`;
}

/** The approval date finalize stored, or null on a quote sent before that. */
export function readAprobada(customFields: unknown): string | null {
  const value = (customFields as { aprobada?: unknown } | null)?.aprobada;
  return typeof value === "string" ? value : null;
}
