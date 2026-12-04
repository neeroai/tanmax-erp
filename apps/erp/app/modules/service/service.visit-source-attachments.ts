// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { z } from "zod";
import { isWhatsappAttachmentBlobPath } from "./service.visit-whatsapp-blob-path";

const inputSchema = z.strictObject({
  requestId: z.string().min(1),
  threadId: z.uuid(),
  attachmentId: z.uuid()
});
const photo = z.object({
  nombre: z.string(),
  tipo: z.string().nullable(),
  ruta: z.string()
});
function containsPhoto(
  context: unknown,
  candidate: { nombre: string; tipo: string; ruta: string }
) {
  const parsed = z.object({ fotos: z.array(photo) }).safeParse(context);
  return (
    parsed.success &&
    parsed.data.fotos.some(
      (item) =>
        item.nombre === candidate.nombre &&
        item.tipo === candidate.tipo &&
        item.ruta === candidate.ruta
    )
  );
}

/**
 * Record one observed legacy Inbox link. This does not copy bytes, close a set,
 * or publish a seal. The legacy client is server-owned; never pass a client or
 * URL supplied by a request. All remote reads are bounded and scope-checked.
 */
export async function observeLegacyVisitAttachment(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const input = parsed.data,
    companyId = ctx.company.id,
    userId = ctx.auditUserId;
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const employee =
        await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId"=${companyId} AND "userId"=${userId} AND role='employee' FOR SHARE`.execute(
          trx
        );
      if (employee.rows.length !== 1)
        return { ok: false as const, reason: "forbidden" as const };
      const found = await sql<{
        customerId: string;
        legacyCompanyId: string;
        legacyClientId: string;
        externalId: string;
        sourceClaim: unknown;
      }>`
        SELECT r."customerId", i."legacyCompanyId"::text AS "legacyCompanyId", i."legacyClientId"::text AS "legacyClientId",
          m."externalRequestId"::text AS "externalId", s."sourceClaim"
        FROM "serviceVisitRequest" r
        JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
        JOIN "serviceVisitLegacyIdentity" i ON i."companyId"=r."companyId" AND i."customerId"=r."customerId" AND i."legacyClientId"::text=r."requesterId"
        JOIN "serviceVisitRequestEvent" e ON e."requestId"=r.id AND e."companyId"=r."companyId" AND e."eventType"='submitted'
        JOIN "serviceVisitRequestNoticeSnapshot" s ON s."eventId"=e.id AND s."companyId"=e."companyId"
        WHERE r.id=${input.requestId} AND r."companyId"=${companyId} AND r."requesterType"='customer'
        FOR UPDATE OF r FOR SHARE OF i, m, s`.execute(trx);
      if (found.rows.length !== 1)
        return { ok: false as const, reason: "notFound" as const };
      const row = found.rows[0];
      const claim = z
        .object({
          sourceRef: z.literal("whatsapp"),
          context: z.object({ hilo_id: z.uuid() }).passthrough()
        })
        .safeParse(row.sourceClaim);
      if (!claim.success || claim.data.context.hilo_id !== input.threadId)
        return { ok: false as const, reason: "unreconciled" as const };
      // The request lock serializes observations with the initial-event seal;
      // later photos remain independent observations and may still arrive.
      const sessions = await legacy
        .from("wa_flow_sesiones")
        .select("hilo_id,cita_id,estado,resultado")
        .eq("hilo_id", input.threadId)
        .eq("cita_id", row.externalId)
        .eq("estado", "completada")
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000));
      const sessionSchema = z.object({
        hilo_id: z.string(),
        cita_id: z.string(),
        estado: z.literal("completada"),
        resultado: z.object({ empresa_id: z.string(), cliente_id: z.string() })
      });
      const session = z.array(sessionSchema).length(1).safeParse(sessions.data);
      if (
        sessions.error ||
        !session.success ||
        session.data[0].hilo_id !== input.threadId ||
        session.data[0].cita_id !== row.externalId ||
        session.data[0].resultado.empresa_id !== row.legacyCompanyId ||
        session.data[0].resultado.cliente_id !== row.legacyClientId
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const source = await legacy
        .from("inbox_adjuntos")
        .select(
          "id,mensaje_id,nombre,tipo,tamano,blob_path,inbox_mensajes!inner(id,hilo_id,direccion,message_id,clave,buzones,inbox_hilos!inner(id,canal,cuenta))"
        )
        .eq("id", input.attachmentId)
        .eq("inbox_mensajes.hilo_id", input.threadId)
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000));
      const fileSchema = z.object({
        id: z.uuid(),
        mensaje_id: z.uuid(),
        nombre: z.string().min(1).max(500),
        tipo: z.string().min(1).max(255),
        tamano: z.number().int().min(1).max(26214400),
        blob_path: z.string().min(1).max(4000),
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
      });
      const files = z.array(fileSchema).length(1).safeParse(source.data);
      if (source.error || !files.success)
        return { ok: false as const, reason: "unreconciled" as const };
      const file = files.data[0];
      if (
        file.id !== input.attachmentId ||
        file.mensaje_id !== file.inbox_mensajes.id ||
        file.inbox_mensajes.hilo_id !== input.threadId ||
        file.inbox_mensajes.inbox_hilos.id !== input.threadId ||
        file.inbox_mensajes.clave !== `wa:${file.inbox_mensajes.message_id}` ||
        !file.inbox_mensajes.buzones.includes(
          file.inbox_mensajes.inbox_hilos.cuenta
        ) ||
        !isWhatsappAttachmentBlobPath(
          file.blob_path,
          file.inbox_mensajes.inbox_hilos.cuenta,
          file.inbox_mensajes.message_id,
          file.nombre
        ) ||
        !(file.tipo.startsWith("image/") || file.tipo === "application/pdf")
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const candidate = {
        nombre: file.nombre,
        tipo: file.tipo,
        ruta: file.blob_path
      };
      let linked = containsPhoto(claim.data.context, candidate);
      if (!linked) {
        const request = await legacy
          .from("cita_solicitudes")
          .select("id,empresa_id,requester_kind,requester_id,context")
          .eq("id", row.externalId)
          .eq("empresa_id", row.legacyCompanyId)
          .limit(2)
          .abortSignal(AbortSignal.timeout(5_000));
        const sourceRequest = z
          .array(
            z.object({
              id: z.string(),
              empresa_id: z.string(),
              requester_kind: z.literal("customer"),
              requester_id: z.string(),
              context: z.unknown()
            })
          )
          .length(1)
          .safeParse(request.data);
        linked =
          !request.error &&
          sourceRequest.success &&
          sourceRequest.data[0].id === row.externalId &&
          sourceRequest.data[0].empresa_id === row.legacyCompanyId &&
          sourceRequest.data[0].requester_id === row.legacyClientId &&
          containsPhoto(sourceRequest.data[0].context, candidate);
      }
      if (!linked) {
        // After cutover the legacy request row may no longer be writable. The
        // durable Inbox spool resolves only an unambiguous post-completion
        // event, and refuses to resolve until historical coverage is certified.
        const queue = await legacy
          .from("citas_wa_attachment_spool")
          .select("id,operation")
          .eq("attachment_id", file.id)
          .eq("message_id", file.mensaje_id)
          .eq("thread_id", input.threadId)
          .limit(21)
          .abortSignal(AbortSignal.timeout(5_000));
        const entries = z
          .array(
            z.object({
              id: z.union([
                z.number().int().refine(Number.isSafeInteger),
                z.string().regex(/^\d+$/)
              ]),
              operation: z.enum(["insert", "prior", "update", "delete"])
            })
          )
          .max(20)
          .safeParse(queue.data);
        if (!queue.error && entries.success) {
          for (const entry of entries.data) {
            if (entry.operation !== "insert" && entry.operation !== "update")
              continue;
            const resolved = await legacy
              .rpc("citas_wa_resolve_attachment", { p_spool_id: entry.id })
              .abortSignal(AbortSignal.timeout(5_000));
            const link = z
              .array(
                z.object({
                  attachment_id: z.uuid(),
                  message_id: z.uuid(),
                  thread_id: z.uuid(),
                  request_id: z.uuid(),
                  legacy_company_id: z.uuid(),
                  legacy_client_id: z.uuid()
                })
              )
              .length(1)
              .safeParse(resolved.data);
            if (
              !resolved.error &&
              link.success &&
              link.data[0].attachment_id === file.id &&
              link.data[0].message_id === file.mensaje_id &&
              link.data[0].thread_id === input.threadId &&
              link.data[0].request_id === row.externalId &&
              link.data[0].legacy_company_id === row.legacyCompanyId &&
              link.data[0].legacy_client_id === row.legacyClientId
            ) {
              linked = true;
              break;
            }
          }
        }
      }
      if (!linked)
        return { ok: false as const, reason: "unreconciled" as const };
      await sql`INSERT INTO "serviceVisitSourceAttachment" ("companyId", "customerId", "requestId", "legacyCompanyId", "legacyClientId",
        "externalRequestId", "sourceThreadId", "sourceMessageId", "sourceAttachmentId", filename, "mediaType", "sourcePathHash", "sourceBytes", "createdBy")
        VALUES (${companyId}, ${row.customerId}, ${input.requestId}, ${row.legacyCompanyId}::uuid, ${row.legacyClientId}::uuid,
          ${row.externalId}::uuid, ${input.threadId}::uuid, ${file.mensaje_id}::uuid, ${file.id}::uuid, ${file.nombre}, ${file.tipo},
          ${createHash("sha256").update(file.blob_path).digest("hex")}, ${file.tamano}, ${userId})
        ON CONFLICT ("companyId", "requestId", "sourceAttachmentId") DO NOTHING`.execute(
        trx
      );
      const saved = await sql<{
        id: string;
      }>`SELECT id FROM "serviceVisitSourceAttachment" WHERE "companyId"=${companyId} AND "customerId"=${row.customerId}
        AND "requestId"=${input.requestId} AND "legacyCompanyId"=${row.legacyCompanyId}::uuid AND "legacyClientId"=${row.legacyClientId}::uuid
        AND "externalRequestId"=${row.externalId}::uuid AND "sourceThreadId"=${input.threadId}::uuid AND "sourceMessageId"=${file.mensaje_id}::uuid
        AND "sourceAttachmentId"=${file.id}::uuid AND filename=${file.nombre} AND "mediaType"=${file.tipo}
        AND "sourcePathHash"=${createHash("sha256").update(file.blob_path).digest("hex")} AND "sourceBytes"=${file.tamano}`.execute(
        trx
      );
      return saved.rows.length === 1
        ? { ok: true as const, id: saved.rows[0].id }
        : { ok: false as const, reason: "conflict" as const };
    });
  } catch {
    return { ok: false as const, reason: "unreconciled" as const };
  }
}
