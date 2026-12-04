// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import { storage } from "@carbon/files";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { z } from "zod";
import { observeLegacyVisitAttachment } from "./service.visit-source-attachments";
import { isWhatsappAttachmentBlobPath } from "./service.visit-whatsapp-blob-path";

const MAX_BYTES = 25 * 1024 * 1024;
const hash = (bytes: Uint8Array | string) =>
  createHash("sha256").update(bytes).digest("hex");
async function bounded(response: Response): Promise<Uint8Array | null> {
  if (!response.ok || !response.body) return null;
  const reader = response.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      parts.push(item.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

/**
 * Not registered as a job or HTTP operation. `source` is server-owned company
 * configuration: never accept its host, token or fetch function from a client.
 * A successful copy is still not evidence that the set of photos is closed.
 */
export async function copyObservedLegacyVisitAttachment(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  input: { requestId: string; threadId: string; attachmentId: string },
  source: {
    enabled?: boolean;
    hostname: string;
    token: string;
    fetch: typeof fetch;
  }
) {
  if (
    source.enabled !== true ||
    !source.token ||
    !/^[a-z0-9.-]+$/i.test(source.hostname)
  )
    return { ok: false as const, reason: "unconfigured" as const };
  const observation = await observeLegacyVisitAttachment(ctx, legacy, input);
  if (!observation.ok) return observation;
  const companyId = ctx.company.id,
    userId = ctx.auditUserId;
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const rows = await sql<{
        id: string;
        customerId: string;
        sourceMessageId: string;
        sourceAttachmentId: string;
        sourceThreadId: string;
        filename: string;
        mediaType: string;
        sourcePathHash: string;
        sourceBytes: string;
      }>`
        SELECT a.id, a."customerId", a."sourceMessageId"::text AS "sourceMessageId", a."sourceAttachmentId"::text AS "sourceAttachmentId",
          a."sourceThreadId"::text AS "sourceThreadId", a.filename, a."mediaType", a."sourcePathHash", a."sourceBytes"::text AS "sourceBytes"
        FROM "serviceVisitSourceAttachment" a JOIN "serviceVisitRequest" r ON r.id=a."requestId" AND r."companyId"=a."companyId" AND r."customerId"=a."customerId"
        WHERE a.id=${observation.id} AND a."companyId"=${companyId} AND a."requestId"=${input.requestId} FOR UPDATE OF r FOR SHARE OF a`.execute(
        trx
      );
      if (rows.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const row = rows.rows[0];
      const result = await legacy
        .from("inbox_adjuntos")
        .select(
          "id,mensaje_id,nombre,tipo,tamano,blob_path,inbox_mensajes!inner(id,hilo_id,direccion,message_id,clave,buzones,inbox_hilos!inner(id,canal,cuenta))"
        )
        .eq("id", row.sourceAttachmentId)
        .eq("inbox_mensajes.hilo_id", row.sourceThreadId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000));
      const schema = z
        .array(
          z.object({
            id: z.uuid(),
            mensaje_id: z.uuid(),
            nombre: z.string(),
            tipo: z.string(),
            tamano: z.number(),
            blob_path: z.string(),
            inbox_mensajes: z.object({
              id: z.uuid(),
              hilo_id: z.uuid(),
              direccion: z.literal("entrante"),
              message_id: z.string().min(1),
              clave: z.string(),
              buzones: z.array(z.string()),
              inbox_hilos: z.object({
                id: z.uuid(),
                canal: z.literal("whatsapp"),
                cuenta: z.string().min(1)
              })
            })
          })
        )
        .length(1);
      const file = schema.safeParse(result.data);
      if (result.error || !file.success)
        return { ok: false as const, reason: "unreconciled" as const };
      const f = file.data[0];
      if (
        f.id !== row.sourceAttachmentId ||
        f.mensaje_id !== row.sourceMessageId ||
        f.inbox_mensajes.id !== row.sourceMessageId ||
        f.inbox_mensajes.hilo_id !== row.sourceThreadId ||
        f.inbox_mensajes.inbox_hilos.id !== row.sourceThreadId ||
        f.inbox_mensajes.clave !== `wa:${f.inbox_mensajes.message_id}` ||
        !f.inbox_mensajes.buzones.includes(
          f.inbox_mensajes.inbox_hilos.cuenta
        ) ||
        !isWhatsappAttachmentBlobPath(
          f.blob_path,
          f.inbox_mensajes.inbox_hilos.cuenta,
          f.inbox_mensajes.message_id,
          f.nombre
        ) ||
        f.nombre !== row.filename ||
        f.tipo !== row.mediaType ||
        String(f.tamano) !== row.sourceBytes ||
        hash(f.blob_path) !== row.sourcePathHash
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const url = new URL(f.blob_path);
      if (
        url.protocol !== "https:" ||
        url.hostname.toLowerCase() !== source.hostname.toLowerCase() ||
        url.port ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const response = await source.fetch(url, {
        headers: { authorization: `Bearer ${source.token}` },
        redirect: "error",
        signal: AbortSignal.timeout(20_000)
      });
      const bytes = await bounded(response);
      if (!bytes || bytes.length !== Number(row.sourceBytes))
        return { ok: false as const, reason: "unreconciled" as const };
      const digest = hash(bytes),
        key = `${companyId}/service-visit-request/${input.requestId}/${row.id}/${digest}`;
      const bucket = storage(ctx.asSystem.supabase).company(companyId);
      const existing = await sql<{
        id: string;
        objectKey: string;
        sha256: string;
        bytes: string;
      }>`SELECT id, "objectKey", sha256, bytes::text AS bytes
        FROM "serviceVisitSourceAttachmentCopy" WHERE "companyId"=${companyId} AND "sourceAttachmentId"=${row.id} FOR SHARE`.execute(
        trx
      );
      if (
        existing.rows.length &&
        (existing.rows[0].objectKey !== key ||
          existing.rows[0].sha256 !== digest ||
          existing.rows[0].bytes !== String(bytes.length))
      )
        return { ok: false as const, reason: "conflict" as const };
      if (!existing.rows.length)
        await bucket.upload(key, bytes, {
          contentType: row.mediaType,
          upsert: false
        });
      // An interrupted upload may already exist; success is based on the stored
      // bytes, never on an upload response or a pre-existing object's name.
      const downloaded = await bucket.download(key);
      if (
        downloaded.error ||
        !downloaded.data ||
        downloaded.data.size !== bytes.length ||
        downloaded.data.size > MAX_BYTES ||
        hash(new Uint8Array(await downloaded.data.arrayBuffer())) !== digest
      )
        return { ok: false as const, reason: "unreconciled" as const };
      if (existing.rows.length)
        return { ok: true as const, id: existing.rows[0].id };
      const receipt = await sql<{
        id: string;
      }>`INSERT INTO "serviceVisitSourceAttachmentCopy" ("companyId", "customerId", "requestId", "sourceAttachmentId", "objectKey", sha256, bytes, "createdBy")
        VALUES (${companyId}, ${row.customerId}, ${input.requestId}, ${row.id}, ${key}, ${digest}, ${bytes.length}, ${userId})
        RETURNING id`.execute(trx);
      return { ok: true as const, id: receipt.rows[0].id };
    });
  } catch {
    return { ok: false as const, reason: "unreconciled" as const };
  }
}

/**
 * An explicit, disabled-by-default cleanup of one reviewed orphan. It uses the
 * same request lock as uploads, derives the path from owned database records,
 * and refuses a receipt, a hash mismatch or a different company.
 */
export async function removeOrphanVisitAttachmentCopy(
  ctx: ServiceContext,
  input: { requestId: string; observationId: string; sha256: string },
  enabled = false
) {
  const valid = z
    .strictObject({
      requestId: z.string().min(1),
      observationId: z.string().min(1),
      sha256: z.string().regex(/^[a-f0-9]{64}$/)
    })
    .safeParse(input);
  if (!enabled || !valid.success)
    return { ok: false as const, reason: "unconfigured" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const companyId = ctx.company.id;
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const rows =
        await sql`SELECT a.id FROM "serviceVisitSourceAttachment" a JOIN "serviceVisitRequest" r
        ON r.id=a."requestId" AND r."companyId"=a."companyId" AND r."customerId"=a."customerId"
        JOIN "userToCompany" u ON u."companyId"=r."companyId" AND u."userId"=${ctx.auditUserId} AND u.role='employee'
        WHERE a.id=${input.observationId} AND a."companyId"=${companyId} AND a."requestId"=${input.requestId}
        FOR UPDATE OF r FOR SHARE OF a, u`.execute(trx);
      if (rows.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const protectedRows =
        await sql`SELECT id FROM "serviceVisitSourceAttachmentCopy" WHERE "companyId"=${companyId} AND "sourceAttachmentId"=${input.observationId}`.execute(
          trx
        );
      if (protectedRows.rows.length)
        return { ok: false as const, reason: "referenced" as const };
      const key = `${companyId}/service-visit-request/${input.requestId}/${input.observationId}/${input.sha256}`;
      const bucket = storage(ctx.asSystem.supabase).company(companyId);
      const object = await bucket.download(key);
      if (
        object.error ||
        !object.data ||
        object.data.size > MAX_BYTES ||
        hash(new Uint8Array(await object.data.arrayBuffer())) !== input.sha256
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const removed = await bucket.remove([key]);
      return removed.error
        ? { ok: false as const, reason: "unreconciled" as const }
        : { ok: true as const };
    });
  } catch {
    return { ok: false as const, reason: "unreconciled" as const };
  }
}
