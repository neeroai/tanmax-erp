// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { z } from "zod";
import { zfd } from "zod-form-data";

/** «Copiar a otro cliente»: who the copy is for (COT-B16). */
export const copyQuoteValidator = z.object({
  customerId: z.string().min(1, "Customer is required"),
  customerContactId: zfd.text(z.string().optional())
});

/** The quote a copy came from, or null on a quote that is not a copy. */
export function readCopiadaDe(
  customFields: unknown
): { id: string; folio: string } | null {
  const value = (customFields as { copiadaDe?: unknown } | null)?.copiadaDe as
    | { id?: unknown; folio?: unknown }
    | null
    | undefined;
  return typeof value?.id === "string" && typeof value.folio === "string"
    ? { id: value.id, folio: value.folio }
    : null;
}
