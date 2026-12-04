// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { KyselyDatabase } from "@carbon/database/client";
import { renderServiceVisitAcknowledgment } from "@carbon/documents/email";
import { parseAbsolute } from "@internationalized/date";
import { sql, type Transaction } from "kysely";
import { z } from "zod";

const text = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((s) => !/\{\{|\}\}|\[[^\]]+\]/.test(s));
const url = z
  .url()
  .max(2000)
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  });
const identity = z.strictObject({
  companyName: text,
  legalName: text,
  legalAddress: text,
  logoUrl: url,
  portalUrl: url,
  supportEmail: z.email(),
  buttonColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  buttonTextColor: z.enum(["#ffffff", "#000000"])
});
const template = z.strictObject({
  subject: text.refine((s) => !/[\r\n]/.test(s)),
  heading: text,
  preheader: text.refine((s) => s.length >= 40 && s.length <= 90),
  body: text,
  typeLabel: text,
  siteLabel: text,
  windowsLabel: text,
  buttonLabel: text,
  fallbackLabel: text,
  helpText: text,
  reasonText: text
});
const facts = z.strictObject({
  typeName: text,
  worksiteName: text,
  windows: z
    .array(
      z
        .strictObject({
          startsAt: z.iso.datetime({ offset: true }),
          endsAt: z.iso.datetime({ offset: true }),
          timezone: text,
          rank: z.number().int().min(1).max(3)
        })
        .refine((w) => {
          try {
            return (
              parseAbsolute(w.endsAt, w.timezone).compare(
                parseAbsolute(w.startsAt, w.timezone)
              ) > 0
            );
          } catch {
            return false;
          }
        })
    )
    .min(1)
    .max(3)
});
const sealedAttachments = z
  .array(
    z.strictObject({
      copyId: z.string().min(1),
      filename: z.string().min(1).max(500),
      mediaType: z.string().min(1).max(255),
      sha256: z.string().regex(/^[a-f0-9]{64}$/),
      bytes: z.number().int().min(1).max(26214400)
    })
  )
  .max(20)
  .refine(
    (list) => list.reduce((total, item) => total + item.bytes, 0) <= 26214400
  );

export async function renderPublishedServiceVisitAcknowledgment(
  trx: Transaction<KyselyDatabase>,
  companyId: string,
  event: { id: string; type: string; requestId: string; version: number }
) {
  if (event.type !== "submitted") return null;
  const result = await sql<{
    publicationId: string;
    sourceVersion: string;
    snapshotId: string;
    sealId: string;
    identity: unknown;
    template: unknown;
    facts: unknown;
    attachments: unknown;
  }>`SELECT p.id AS "publicationId", p."sourceVersion",
        s.id AS "snapshotId", seal.id AS "sealId", p.identity, p.template, s.facts, seal.attachments
        FROM "serviceVisitRequestNoticeSnapshot" s
        JOIN "serviceVisitEmailPublication" p ON p."companyId"=s."companyId" AND p."eventType"='submitted'
        JOIN "serviceVisitRequestEvent" e ON e.id=s."eventId" AND e."companyId"=s."companyId" AND e."requestId"=s."requestId"
        JOIN "serviceVisitRequest" r ON r.id=s."requestId" AND r."companyId"=s."companyId"
        JOIN "serviceVisitLegacyRequest" m ON m."requestId"=r.id AND m."companyId"=r."companyId"
        JOIN "serviceVisitLegacyIdentity" i ON i."companyId"=r."companyId" AND i."customerId"=r."customerId" AND i."legacyClientId"::text=r."requesterId"
        JOIN "serviceVisitRequestAttachmentSeal" seal ON seal."eventId"=e.id AND seal."companyId"=e."companyId"
          AND seal."requestId"=r.id AND seal."customerId"=r."customerId" AND seal."externalRequestId"=m."externalRequestId"
          AND seal."legacyCompanyId"=i."legacyCompanyId" AND seal."legacyClientId"=i."legacyClientId"
        WHERE s."companyId"=${companyId} AND s."eventId"=${event.id} AND s."requestId"=${event.requestId}
          AND e."eventType"='submitted' AND e.version=${event.version}
        FOR SHARE OF s, p, seal, i, m`.execute(trx);
  const row = result.rows[0];
  if (result.rows.length !== 1 || !row) return null;
  const brand = identity.safeParse(row.identity);
  const copy = template.safeParse(row.template);
  const submitted = facts.safeParse(row.facts);
  const sealed = sealedAttachments.safeParse(row.attachments);
  if (!brand.success || !copy.success || !submitted.success || !sealed.success)
    return null;
  const attachments: {
    filename: string;
    mediaType: string;
    sha256: string;
    bytes: number;
    objectKey: string;
  }[] = [];
  for (const item of sealed.data) {
    const rows = await sql<{
      objectKey: string;
    }>`SELECT c."objectKey" FROM "serviceVisitSourceAttachmentCopy" c
          JOIN "serviceVisitSourceAttachment" a ON a.id=c."sourceAttachmentId" AND a."companyId"=c."companyId" AND a."requestId"=c."requestId"
          WHERE c.id=${item.copyId} AND c."companyId"=${companyId} AND c."requestId"=${event.requestId}
            AND c.sha256=${item.sha256} AND c.bytes=${item.bytes} AND a.filename=${item.filename} AND a."mediaType"=${item.mediaType}
            AND c."objectKey"=${companyId + "/service-visit-request/" + event.requestId + "/"} || a.id || '/' || c.sha256 FOR SHARE OF a, c`.execute(
      trx
    );
    const attachmentCopy = rows.rows[0];
    if (rows.rows.length !== 1 || !attachmentCopy) return null;
    // Attachment names cannot contain path separators or control characters.
    // oxlint-disable-next-line no-control-regex
    const filename = item.filename.replace(/[\x00-\x1f\x7f/\\]/g, "_");
    attachments.push({
      filename,
      mediaType: item.mediaType,
      sha256: item.sha256,
      bytes: item.bytes,
      objectKey: attachmentCopy.objectKey
    });
  }
  return {
    message: await renderServiceVisitAcknowledgment({
      identity: brand.data,
      template: copy.data,
      facts: submitted.data
    }),
    publicationId: row.publicationId,
    publicationVersion: row.sourceVersion,
    noticeSnapshotId: row.snapshotId,
    attachmentSealId: row.sealId,
    replyTo: brand.data.supportEmail,
    attachments
  };
}
