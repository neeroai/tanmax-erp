// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import { storage } from "@carbon/files";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

/** Caller must first authorize an office employee for service.visits Edit. */
export async function readOfficeVisitRequestAttachment(
  client: SupabaseClient,
  companyId: string,
  requestId: string,
  copyId: string
) {
  const copyResult = await client
    .from("serviceVisitSourceAttachmentCopy")
    .select("id,requestId,companyId,sourceAttachmentId,objectKey,sha256,bytes")
    .eq("id", copyId)
    .eq("requestId", requestId)
    .eq("companyId", companyId)
    .maybeSingle();
  const copy = z
    .object({
      id: z.string(),
      requestId: z.string(),
      companyId: z.string(),
      sourceAttachmentId: z.string(),
      objectKey: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().positive().max(26214400)
    })
    .safeParse(copyResult.data);
  if (
    copyResult.error ||
    !copy.success ||
    copy.data.id !== copyId ||
    copy.data.requestId !== requestId ||
    copy.data.companyId !== companyId
  )
    return null;
  const observed = await client
    .from("serviceVisitSourceAttachment")
    .select("id,requestId,companyId,mediaType")
    .eq("id", copy.data.sourceAttachmentId)
    .eq("requestId", requestId)
    .eq("companyId", companyId)
    .maybeSingle();
  const meta = z
    .object({
      id: z.string(),
      requestId: z.string(),
      companyId: z.string(),
      mediaType: z.string()
    })
    .safeParse(observed.data);
  if (
    observed.error ||
    !meta.success ||
    meta.data.id !== copy.data.sourceAttachmentId ||
    meta.data.requestId !== requestId ||
    meta.data.companyId !== companyId
  )
    return null;
  const expectedKey = `${companyId}/service-visit-request/${requestId}/${meta.data.id}/${copy.data.sha256}`;
  if (copy.data.objectKey !== expectedKey) return null;
  const file = await storage(client).company(companyId).download(expectedKey);
  if (
    file.error ||
    !file.data ||
    file.data.size !== copy.data.bytes ||
    file.data.size > 26214400
  )
    return null;
  const bytes = new Uint8Array(await file.data.arrayBuffer());
  if (createHash("sha256").update(bytes).digest("hex") !== copy.data.sha256)
    return null;
  // Only raster images/PDF with their expected magic are safe for inline
  // preview; every other type is a non-executable attachment.
  const starts = (...values: number[]) =>
    values.every((v, i) => bytes[i] === v);
  const mime = meta.data.mediaType;
  const preview =
    (mime === "image/jpeg" && starts(0xff, 0xd8, 0xff)) ||
    (mime === "image/png" &&
      starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) ||
    (mime === "image/webp" &&
      starts(0x52, 0x49, 0x46, 0x46) &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50) ||
    (mime === "application/pdf" && starts(0x25, 0x50, 0x44, 0x46, 0x2d));
  return { bytes, mime: preview ? mime : "application/octet-stream", preview };
}
