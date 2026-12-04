// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { sql } from "kysely";

/**
 * Create reviewable per-channel records without sending. The legacy identity
 * client, tenant mail sender and WhatsApp route do not yet have a verified
 * configuration; no address or outbound call can be inferred from a request.
 */
export async function stageServiceVisitDeliveries(
  db: Kysely<KyselyDatabase>,
  companyId: string | null = null
): Promise<number> {
  const result = await sql<{ count: string }>`
    WITH candidates AS (
      SELECT d.id, d."companyId", d."recipientType", d."createdBy"
      FROM "serviceVisitRequestDelivery" d
      WHERE d.status = 'pending'
        AND (${companyId}::text IS NULL OR d."companyId" = ${companyId})
        AND (
          (d."recipientType" IN ('customer', 'internal') AND NOT EXISTS (
            SELECT 1 FROM "serviceVisitRequestDeliveryAttempt" a
            WHERE a."deliveryId" = d.id AND a."companyId" = d."companyId" AND a.channel = 'email'
          )) OR (d."recipientType" = 'customer' AND NOT EXISTS (
            SELECT 1 FROM "serviceVisitRequestDeliveryAttempt" a
            WHERE a."deliveryId" = d.id AND a."companyId" = d."companyId" AND a.channel = 'whatsapp'
          )) OR (d."recipientType" NOT IN ('customer', 'internal') AND NOT EXISTS (
            SELECT 1 FROM "serviceVisitRequestDeliveryAttempt" a
            WHERE a."deliveryId" = d.id AND a."companyId" = d."companyId" AND a.channel = 'unresolved'
          ))
        )
      ORDER BY d."createdAt", d.id
      LIMIT 100
      FOR UPDATE OF d SKIP LOCKED
    ), channels AS (
      SELECT c.*, x.channel, x.reason
      FROM candidates c
      CROSS JOIN LATERAL (
        SELECT 'email'::text AS channel,
          CASE WHEN c."recipientType" = 'customer'
            THEN 'legacy_recipient_and_company_transport_unconfigured'
            ELSE 'operations_recipient_and_company_transport_unconfigured' END AS reason
        WHERE c."recipientType" IN ('customer', 'internal')
        UNION ALL
        SELECT 'whatsapp', 'legacy_recipient_and_company_transport_unconfigured'
        WHERE c."recipientType" = 'customer'
        UNION ALL
        SELECT 'unresolved', 'recipient_type_unrecognized'
        WHERE c."recipientType" NOT IN ('customer', 'internal')
      ) x
    ), inserted AS (
      INSERT INTO "serviceVisitRequestDeliveryAttempt"
        ("companyId", "deliveryId", channel, "reviewReason", "createdBy")
      SELECT "companyId", id, channel, reason, "createdBy" FROM channels
      ON CONFLICT ("deliveryId", "companyId", channel) DO NOTHING
      RETURNING id
    )
    SELECT count(*)::text AS count FROM inserted`.execute(db);
  return Number(result.rows[0]?.count ?? "0");
}
