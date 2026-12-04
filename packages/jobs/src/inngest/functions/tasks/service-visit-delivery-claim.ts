// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { sql } from "kysely";
import { z } from "zod";
import { renderPublishedServiceVisitAcknowledgment } from "./service-visit-acknowledgment-renderer";

const messageSchema = z.strictObject({
  subject: z.string().min(1).max(2_000),
  text: z.string().min(1).max(500_000),
  html: z.string().min(1).max(500_000)
});
const mail = z.email();
const attachmentManifest = z
  .array(
    z.strictObject({
      filename: z.string().min(1).max(500),
      mediaType: z.string().min(1).max(255),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().min(1).max(26214400),
      objectKey: z.string().min(1).max(2000)
    })
  )
  .max(20)
  .refine(
    (items) => items.reduce((total, item) => total + item.bytes, 0) <= 26214400
  );

type Envelope = {
  attemptId: string;
  companyId: string;
  sender: string;
  recipient: string;
  replyTo: string | null;
  attachments: ReadonlyArray<
    Readonly<z.infer<typeof attachmentManifest>[number]>
  >;
  message: Readonly<z.infer<typeof messageSchema>>;
};

/**
 * A configured Resend domain is verified using the company's credential.
 * Retrieve by ID avoids relying on a partial list:
 * https://resend.com/docs/api-reference/domains/get-domain
 */
async function senderIsVerified(
  sender: string,
  domainId: string,
  credential: string,
  get: typeof fetch
): Promise<boolean> {
  try {
    const domain = sender.slice(sender.lastIndexOf("@") + 1).toLowerCase();
    if (!z.uuid().safeParse(domainId).success) return false;
    const response = await get(`https://api.resend.com/domains/${domainId}`, {
      method: "GET",
      headers: { authorization: `Bearer ${credential}` },
      redirect: "error",
      signal: AbortSignal.timeout(5_000)
    });
    if (!response.ok) return false;
    const data: unknown = await response.json();
    const source = z
      .object({
        object: z.literal("domain"),
        id: z.uuid(),
        name: z.string(),
        status: z.string(),
        capabilities: z.object({ sending: z.string() })
      })
      .safeParse(data);
    return (
      source.success &&
      source.data.id.toLowerCase() === domainId.toLowerCase() &&
      source.data.name.toLowerCase() === domain &&
      source.data.status === "verified" &&
      source.data.capabilities.sending === "enabled"
    );
  } catch {
    return false;
  }
}

/**
 * Internal delivery primitive. No runtime worker registers this function. The
 * injected sender must be a company-scoped Resend adapter; a crash or any
 * unclear outcome becomes uncertain and is never replayed automatically.
 * The renderer loads approved event-specific templates and closed attachment
 * sets, never caller-provided content. The recovery interval must exceed the 20s
 * sender deadline and the transport's maximum lifetime; an abort is not
 * evidence that the provider rejected the message.
 * Source clients and company configuration are rechecked while the claim row
 * is locked. Shared legacy clients may still change after this observation,
 * so production activation requires the separate writer/cutover proof.
 */
export async function runServiceVisitCustomerEmail(
  db: Kysely<KyselyDatabase>,
  legacy: SupabaseClient,
  input: { companyId: string; attemptId: string; expectedVersion: number },
  deps: {
    fetch: typeof fetch;
    send: (
      envelope: Readonly<Envelope>,
      credential: string,
      signal: AbortSignal
    ) => Promise<{ id: string } | null>;
    sendTimeoutMs?: number;
  }
): Promise<{ status: "blocked" | "delivered" | "uncertain" }> {
  const timeout = deps.sendTimeoutMs ?? 20_000;
  if (
    !Number.isInteger(input.expectedVersion) ||
    input.expectedVersion < 0 ||
    !Number.isInteger(timeout) ||
    timeout < 1 ||
    timeout > 20_000
  )
    return { status: "blocked" };

  let claim: { envelope: Envelope; credential: string; version: number } | null;
  try {
    claim = await db.transaction().execute(async (trx) => {
      const rows = await sql<{
        id: string;
        version: number;
        createdBy: string;
        legacyCompanyId: string;
        legacyClientId: string;
        legacyUserId: string;
        sender: string | null;
        domainId: string | null;
        secretRef: string | null;
        eventId: string;
        eventType: string;
        requestId: string;
        eventVersion: number;
      }>`SELECT a.id, a.version, a."createdBy", identity."legacyCompanyId"::text AS "legacyCompanyId",
      identity."legacyClientId"::text AS "legacyClientId", identity."legacyUserId"::text AS "legacyUserId",
      ci.metadata->>'fromEmail' AS sender, ci.metadata->>'resendDomainId' AS "domainId", ci."secretRef",
      e.id AS "eventId", e."eventType", e."requestId", e.version AS "eventVersion"
      FROM "serviceVisitRequestDeliveryAttempt" a
      JOIN "serviceVisitRequestDelivery" d ON d.id=a."deliveryId" AND d."companyId"=a."companyId"
      JOIN "serviceVisitRequestEvent" e ON e.id=d."eventId" AND e."companyId"=d."companyId"
      JOIN "serviceVisitRequest" r ON r.id=e."requestId" AND r."companyId"=e."companyId"
      JOIN "serviceVisitLegacyIdentity" identity ON identity."companyId"=r."companyId" AND identity."customerId"=r."customerId"
        AND identity."legacyClientId"::text=d."recipientId"
      JOIN "serviceVisitLegacyCustomer" customer ON customer."companyId"=identity."companyId" AND customer."customerId"=identity."customerId"
        AND customer."legacyCompanyId"=identity."legacyCompanyId"
      JOIN "customerAccount" account ON account.id=identity."userId" AND account."companyId"=identity."companyId"
        AND account."customerId"=identity."customerId" AND account.active
      JOIN "userToCompany" membership ON membership."userId"=identity."userId" AND membership."companyId"=identity."companyId" AND membership.role='customer'
      JOIN "companyIntegration" ci ON ci."companyId"=a."companyId" AND ci.id='email' AND ci.active
        AND ci.metadata->>'provider'='resend'
      WHERE a.id=${input.attemptId} AND a."companyId"=${input.companyId} AND a.status='blocked' AND a.channel='email'
        AND a.version=${input.expectedVersion} AND d.status='pending' AND d."recipientType"='customer'
      FOR UPDATE OF a FOR SHARE OF identity, customer, account, membership, ci`.execute(
        trx
      );
      const row = rows.rows[0];
      if (rows.rows.length !== 1 || !row) return null;
      if (
        !row.sender ||
        !mail.safeParse(row.sender).success ||
        !row.secretRef ||
        !row.domainId
      )
        return null;
      const rendered = await renderPublishedServiceVisitAcknowledgment(
        trx,
        input.companyId,
        {
          id: row.eventId,
          type: row.eventType,
          requestId: row.requestId,
          version: row.eventVersion
        }
      );
      const value = z
        .strictObject({
          message: messageSchema,
          publicationId: z.string().min(1),
          publicationVersion: z.string().min(1),
          noticeSnapshotId: z.string().min(1),
          attachmentSealId: z.string().min(1),
          replyTo: z.email(),
          attachments: attachmentManifest
        })
        .safeParse(rendered);
      if (!value.success) return null;
      const parsed = messageSchema.safeParse(value.data.message);
      if (!parsed.success) return null;
      const secret = await sql<{
        apiKey: string | null;
      }>`SELECT public.get_integration_secret(${input.companyId}, 'email')->>'apiKey' AS "apiKey"`.execute(
        trx
      );
      const credential = secret.rows[0]?.apiKey;
      if (typeof credential !== "string" || !credential.trim()) return null;
      let recipient;
      try {
        const source = await legacy
          .from("clients")
          .select("id,empresa_id,auth_user_id,status,email")
          .eq("id", row.legacyClientId)
          .eq("empresa_id", row.legacyCompanyId)
          .limit(2)
          .abortSignal(AbortSignal.timeout(5_000));
        const client = source.data?.[0];
        if (source.error || source.data?.length !== 1 || !client) return null;
        if (
          client.id !== row.legacyClientId ||
          client.empresa_id !== row.legacyCompanyId ||
          client.auth_user_id !== row.legacyUserId ||
          client.status !== "active" ||
          typeof client.email !== "string" ||
          !mail.safeParse(client.email).success
        )
          return null;
        recipient = client.email;
      } catch {
        return null;
      }
      const sourceTime = await sql<{
        observedAt: string;
      }>`SELECT clock_timestamp()::text AS "observedAt"`.execute(trx);
      const observedAt = sourceTime.rows[0]?.observedAt;
      if (!observedAt) return null;
      if (
        !(await senderIsVerified(
          row.sender,
          row.domainId,
          credential,
          deps.fetch
        ))
      )
        return null;
      const envelope: Envelope = Object.freeze({
        attemptId: row.id,
        companyId: input.companyId,
        sender: row.sender,
        recipient,
        replyTo: value.data.replyTo,
        message: Object.freeze({ ...parsed.data }),
        attachments: Object.freeze(
          value.data.attachments.map((item) => Object.freeze({ ...item }))
        )
      });
      await sql`INSERT INTO "serviceVisitRequestDeliveryEnvelope"
      ("companyId", "attemptId", provider, sender, recipient, message, "sourceClientId", "sourceUserId", "sourceCompanyId", "sourceObservedAt", "createdBy", "publicationId", "publicationVersion", "noticeSnapshotId", "attachmentSealId", "replyTo", "attachmentManifest")
      VALUES (${input.companyId}, ${row.id}, 'resend', ${row.sender}, ${recipient}, ${JSON.stringify(parsed.data)}::jsonb,
        ${row.legacyClientId}::uuid, ${row.legacyUserId}::uuid, ${row.legacyCompanyId}::uuid, ${observedAt}::timestamptz, ${row.createdBy},
        ${value.data.publicationId}, ${value.data.publicationVersion}, ${value.data.noticeSnapshotId}, ${value.data.attachmentSealId}, ${value.data.replyTo}, ${JSON.stringify(value.data.attachments)}::jsonb)`.execute(
        trx
      );
      const updated = await sql<{
        version: number;
      }>`UPDATE "serviceVisitRequestDeliveryAttempt"
      SET status='attempting', "reviewReason"='provider_send_pending', "attemptedAt"=clock_timestamp(),
        "updatedAt"=clock_timestamp(), version=version+1
      WHERE id=${row.id} AND "companyId"=${input.companyId} AND status='blocked' AND version=${input.expectedVersion}
      RETURNING version`.execute(trx);
      const claimed = updated.rows[0];
      if (updated.rows.length !== 1 || !claimed)
        throw new Error("DELIVERY_CLAIM_CONFLICT");
      return { envelope, credential, version: claimed.version };
    });
  } catch {
    // A configuration or database failure must not reveal secrets or create
    // an untracked send. The transaction rolls back before any provider call.
    return { status: "blocked" };
  }
  if (!claim) return { status: "blocked" };

  let response: { id: string } | null = null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    response = await Promise.race([
      deps.send(claim.envelope, claim.credential, controller.signal),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, timeout);
      })
    ]);
  } catch {
    /* uncertain, never retry */
  } finally {
    if (timer) clearTimeout(timer);
  }
  const confirmed =
    typeof response?.id === "string" && response.id.trim().length > 0;
  let updated;
  try {
    updated = await sql<{
      status: string;
    }>`UPDATE "serviceVisitRequestDeliveryAttempt"
    SET status=${confirmed ? "delivered" : "uncertain"},
      "reviewReason"=${confirmed ? "provider_confirmed" : "provider_outcome_unconfirmed"},
      "providerReference"=${confirmed ? response!.id : null}, "completedAt"=clock_timestamp(),
      "updatedAt"=clock_timestamp(), version=version+1
    WHERE id=${input.attemptId} AND "companyId"=${input.companyId} AND status='attempting' AND version=${claim.version}
    RETURNING status`.execute(db);
  } catch {
    // The provider may already have accepted; the recovery sweep will move
    // the durable claim to manual review, never to an automatic retry.
    return { status: "uncertain" };
  }
  return {
    status: updated.rows[0]?.status === "delivered" ? "delivered" : "uncertain"
  };
}
