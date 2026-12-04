// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

// Tanmax v1: a quote without a drawing (COT-F7). Five questions; the executive
// adds the partidas by hand with the catalogue. Expected values: tanmax-admin
// lib/drafts/sin-plano.ts.

import { z } from "zod";
import { zfd } from "zod-form-data";

export const MOTORIZATIONS = ["manual", "motorizado", "no_se"] as const;

export const newQuoteValidator = z.object({
  customerId: z.string().min(1, "Customer is required"),
  proyecto: z.string().trim().min(1, "The project is required").max(160),
  alcance: z.string().trim().min(1, "The scope is required").max(2000),
  ciudad: zfd.text(z.string().trim().max(120).optional()),
  motorizacion: z.enum(MOTORIZATIONS)
});

/** What the quote stores: the answers, and that no drawing backs it (COT-F8). */
export function newQuoteFields(
  form: z.infer<typeof newQuoteValidator>,
  customerCity: string | null
) {
  return {
    proyecto: form.proyecto,
    alcance: form.alcance,
    ciudad: form.ciudad || customerCity || null,
    motorizacion: form.motorizacion,
    sinPlano: true
  };
}

/** A quote made by hand has no drawing to open. */
export function isSinPlano(customFields: unknown): boolean {
  return (customFields as { sinPlano?: unknown } | null)?.sinPlano === true;
}
