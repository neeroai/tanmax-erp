// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { parseAbsolute } from "@internationalized/date";
import { z } from "zod";

const order = z
  .object({
    salesOrderId: z.string().trim().min(1).max(100),
    folio: z.string().trim().min(1).max(100),
    orderType: z.enum(["unico", "produccion", "base", "other"]),
    productionComplete: z.boolean(),
    cancelled: z.boolean(),
    openRequestIds: z.array(z.string().uuid()).max(10000)
  })
  .strict();

const snapshot = z
  .object({
    companyId: z.string().min(1).max(100),
    capturedAt: z.string().refine((value) => {
      try {
        parseAbsolute(value, "UTC");
        return true;
      } catch {
        return false;
      }
    }),
    complete: z.boolean(),
    coverage: z
      .object({
        production: z.boolean(),
        cancellations: z.boolean(),
        requests: z.boolean(),
        mappings: z.boolean()
      })
      .strict(),
    orders: z.array(order).max(100000)
  })
  .strict();

const mappingRequest = z
  .object({
    companyId: z.string().min(1).max(100),
    command: z.literal("mappings")
  })
  .strict();

/** Classify an authenticated envelope; a claimed snapshot is usable only when
 * every independently gathered source reports complete coverage. */
export function parseSaeSnapshot(input: unknown, companyId: string) {
  const mapping = mappingRequest.safeParse(input);
  if (mapping.success && mapping.data.companyId === companyId) {
    return { type: "mappings" as const };
  }
  const parsed = snapshot.safeParse(input);
  if (!parsed.success || parsed.data.companyId !== companyId) {
    return { type: "invalid" as const };
  }
  return {
    type: "snapshot" as const,
    data: parsed.data,
    complete:
      parsed.data.complete && Object.values(parsed.data.coverage).every(Boolean)
  };
}
