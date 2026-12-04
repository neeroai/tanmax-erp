// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { ServiceContext } from "@carbon/api/service-fn.server";
import { storage } from "@carbon/files";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { z } from "zod";

const sha = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
const claimSchema = z.strictObject({
  sourceRef: z.literal("whatsapp"),
  context: z.strictObject({
    canal: z.literal("whatsapp"),
    hilo_id: z.uuid(),
    motivo: z.string().nullable().optional(),
    fotos: z
      .array(
        z.strictObject({
          nombre: z.string().min(1).max(500),
          tipo: z.string().min(1).max(255),
          ruta: z.string().min(1).max(4000)
        })
      )
      .max(20)
  })
});

/** Seals only the submission event's verified photo list, not later photos. */
export async function sealInitialWhatsappVisitAttachments(
  ctx: ServiceContext,
  legacy: SupabaseClient,
  raw: unknown
) {
  const input = z.strictObject({ requestId: z.string().min(1) }).safeParse(raw);
  if (!input.success)
    return { ok: false as const, reason: "validation" as const };
  if (
    ctx.actor.type !== "user" ||
    ctx.actor.role !== "employee" ||
    !ctx.can({ "service.visits": "Edit" })
  )
    return { ok: false as const, reason: "forbidden" as const };
  const companyId = ctx.company.id,
    userId = ctx.auditUserId,
    requestId = input.data.requestId;
  try {
    return await ctx.asSystem.pg.transaction().execute(async (trx) => {
      const employee =
        await sql`SELECT "userId" FROM "userToCompany" WHERE "companyId"=${companyId} AND "userId"=${userId} AND role='employee' FOR SHARE`.execute(
          trx
        );
      if (employee.rows.length !== 1)
        return { ok: false as const, reason: "forbidden" as const };
      const result = await sql<{
        customerId: string;
        eventId: string;
        externalId: string;
        legacyCompanyId: string;
        legacyClientId: string;
        sourceClaim: unknown;
      }>`
        SELECT r."customerId", e.id AS "eventId", m."externalRequestId"::text AS "externalId", i."legacyCompanyId"::text AS "legacyCompanyId",
          i."legacyClientId"::text AS "legacyClientId", s."sourceClaim"
        FROM "serviceVisitRequest" r JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
        JOIN "serviceVisitLegacyIdentity" i ON i."companyId"=r."companyId" AND i."customerId"=r."customerId" AND i."legacyClientId"::text=r."requesterId"
        JOIN "serviceVisitRequestEvent" e ON e."requestId"=r.id AND e."companyId"=r."companyId" AND e."eventType"='submitted'
        JOIN "serviceVisitRequestNoticeSnapshot" s ON s."eventId"=e.id AND s."companyId"=e."companyId"
        WHERE r.id=${requestId} AND r."companyId"=${companyId} AND r."requesterType"='customer' FOR UPDATE OF r FOR SHARE OF i, m, s`.execute(
        trx
      );
      if (result.rows.length !== 1)
        return { ok: false as const, reason: "unreconciled" as const };
      const row = result.rows[0],
        claim = claimSchema.safeParse(row.sourceClaim);
      if (!claim.success)
        return { ok: false as const, reason: "unreconciled" as const };
      const thread = claim.data.context.hilo_id;
      const sessions = await legacy
        .from("wa_flow_sesiones")
        .select("hilo_id,cita_id,estado,resultado")
        .eq("hilo_id", thread)
        .eq("cita_id", row.externalId)
        .eq("estado", "completada")
        .limit(2)
        .abortSignal(AbortSignal.timeout(5_000));
      const session = z
        .array(
          z.object({
            hilo_id: z.string(),
            cita_id: z.string(),
            estado: z.literal("completada"),
            resultado: z.object({
              empresa_id: z.string(),
              cliente_id: z.string()
            })
          })
        )
        .length(1)
        .safeParse(sessions.data);
      if (
        sessions.error ||
        !session.success ||
        session.data[0].hilo_id !== thread ||
        session.data[0].cita_id !== row.externalId ||
        session.data[0].resultado.empresa_id !== row.legacyCompanyId ||
        session.data[0].resultado.cliente_id !== row.legacyClientId
      )
        return { ok: false as const, reason: "unreconciled" as const };
      const observed = await sql<{
        id: string;
        filename: string;
        mediaType: string;
        sourcePathHash: string;
        copyId: string;
        sha256: string;
        bytes: string;
        objectKey: string;
      }>`SELECT a.id, a.filename, a."mediaType", a."sourcePathHash", c.id AS "copyId",
        c.sha256, c.bytes::text AS bytes, c."objectKey" FROM "serviceVisitSourceAttachment" a
        JOIN "serviceVisitSourceAttachmentCopy" c ON c."sourceAttachmentId"=a.id AND c."companyId"=a."companyId" AND c."requestId"=a."requestId" AND c."customerId"=a."customerId"
        WHERE a."companyId"=${companyId} AND a."requestId"=${requestId} AND a."customerId"=${row.customerId}
          AND a."sourceThreadId"=${thread}::uuid AND a."legacyCompanyId"=${row.legacyCompanyId}::uuid AND a."legacyClientId"=${row.legacyClientId}::uuid
          AND a."externalRequestId"=${row.externalId}::uuid FOR SHARE OF a, c`.execute(
        trx
      );
      const attachments: {
        copyId: string;
        filename: string;
        mediaType: string;
        sha256: string;
        bytes: number;
      }[] = [];
      const seen = new Set<string>();
      const bucket = storage(ctx.asSystem.supabase).company(companyId);
      for (const photo of claim.data.context.fotos) {
        const matches = observed.rows.filter(
          (a) =>
            a.filename === photo.nombre &&
            a.mediaType === photo.tipo &&
            a.sourcePathHash === sha(photo.ruta)
        );
        if (matches.length !== 1 || seen.has(matches[0].id))
          return { ok: false as const, reason: "unreconciled" as const };
        const a = matches[0];
        seen.add(a.id);
        const key = `${companyId}/service-visit-request/${requestId}/${a.id}/${a.sha256}`;
        if (a.objectKey !== key)
          return { ok: false as const, reason: "unreconciled" as const };
        const file = await bucket.download(key);
        const size = Number(a.bytes);
        if (
          file.error ||
          !file.data ||
          !Number.isInteger(size) ||
          size < 1 ||
          size > 26214400 ||
          file.data.size !== size ||
          sha(new Uint8Array(await file.data.arrayBuffer())) !== a.sha256
        )
          return { ok: false as const, reason: "unreconciled" as const };
        attachments.push({
          copyId: a.copyId,
          filename: a.filename,
          mediaType: a.mediaType,
          sha256: a.sha256,
          bytes: size
        });
      }
      const revision = sha(
        JSON.stringify([
          row.legacyCompanyId,
          row.legacyClientId,
          row.externalId,
          thread,
          attachments
        ])
      );
      await sql`INSERT INTO "serviceVisitRequestAttachmentSeal" ("companyId", "customerId", "requestId", "eventId", "legacyCompanyId", "legacyClientId", "externalRequestId", "sourceRevision", attachments, "verifiedBy", "verifiedAt")
        VALUES (${companyId}, ${row.customerId}, ${requestId}, ${row.eventId}, ${row.legacyCompanyId}::uuid, ${row.legacyClientId}::uuid,
          ${row.externalId}::uuid, ${revision}, ${JSON.stringify(attachments)}::jsonb, ${userId}, clock_timestamp())
        ON CONFLICT ("eventId", "companyId") DO NOTHING`.execute(trx);
      const seal = await sql<{
        id: string;
      }>`SELECT id FROM "serviceVisitRequestAttachmentSeal" WHERE "companyId"=${companyId} AND "requestId"=${requestId}
        AND "eventId"=${row.eventId} AND "customerId"=${row.customerId} AND "legacyCompanyId"=${row.legacyCompanyId}::uuid
        AND "legacyClientId"=${row.legacyClientId}::uuid AND "externalRequestId"=${row.externalId}::uuid
        AND "sourceRevision"=${revision} AND attachments=${JSON.stringify(attachments)}::jsonb`.execute(
        trx
      );
      return seal.rows.length === 1
        ? { ok: true as const, id: seal.rows[0].id }
        : { ok: false as const, reason: "conflict" as const };
    });
  } catch {
    return { ok: false as const, reason: "unreconciled" as const };
  }
}
