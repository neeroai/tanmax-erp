// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { fromDate, parseDate } from "@internationalized/date";

// Tanmax's folio and vigencia rules for the quote that goes out to a customer.

export const QUOTE_FOLIO_SEQUENCE = "quoteFolio";
export const QUOTE_TIME_ZONE = "America/Mexico_City";
export const QUOTE_VIGENCIA_DAYS = 15;

const FOLIO = /^COT-\d{6}$/;

/** True when the quote already carries a Tanmax folio (COT- plus six digits). */
export function hasFolio(quoteId: string): boolean {
  return FOLIO.test(quoteId);
}

/** The last valid day (YYYY-MM-DD): the approval's Mexico City date plus 15 days. */
export function vigenciaHasta(approvedAt: Date): string {
  return fromDate(approvedAt, QUOTE_TIME_ZONE)
    .add({ days: QUOTE_VIGENCIA_DAYS })
    .toString()
    .slice(0, 10);
}

/** The approval date (YYYY-MM-DD) a vigencia was counted from. */
export function fechaDeAprobacion(vigencia: string): string {
  return parseDate(vigencia).subtract({ days: QUOTE_VIGENCIA_DAYS }).toString();
}
