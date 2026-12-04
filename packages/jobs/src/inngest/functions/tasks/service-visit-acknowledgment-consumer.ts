// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHash } from "node:crypto";
import type { Kysely, KyselyDatabase } from "@carbon/database/client";
import { storage } from "@carbon/files";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { runPublishedServiceVisitAcknowledgment } from "./service-visit-delivery-published";

/** Not registered with a worker. Activation is deliberately absent by default. */
export async function consumeServiceVisitAcknowledgment(
  db: Kysely<KyselyDatabase>,
  legacy: SupabaseClient,
  input: { companyId: string; attemptId: string; expectedVersion: number },
  options: {
    enabled?: boolean;
    fetch?: typeof fetch;
    sendTimeoutMs?: number;
    carbonStorage?: SupabaseClient;
  } = {}
): Promise<{ status: "blocked" | "delivered" | "uncertain" }> {
  if (options.enabled !== true) return { status: "blocked" };
  const request = options.fetch ?? fetch;
  return runPublishedServiceVisitAcknowledgment(db, legacy, input, {
    fetch: request,
    sendTimeoutMs: options.sendTimeoutMs,
    send: async (envelope, credential, signal) => {
      if (!envelope.replyTo) return null;
      const attachments: {
        filename: string;
        content_type: string;
        content: string;
      }[] = [];
      if (envelope.attachments.length && !options.carbonStorage) return null;
      for (const item of envelope.attachments) {
        const file = await storage(options.carbonStorage!)
          .company(envelope.companyId)
          .download(item.objectKey);
        if (
          file.error ||
          !file.data ||
          file.data.size !== item.bytes ||
          file.data.size > 26214400
        )
          return null;
        const bytes = new Uint8Array(await file.data.arrayBuffer());
        if (createHash("sha256").update(bytes).digest("hex") !== item.sha256)
          return null;
        attachments.push({
          filename: item.filename,
          content_type: item.mediaType,
          content: Buffer.from(bytes).toString("base64")
        });
      }
      const key = createHash("sha256")
        .update(JSON.stringify([envelope.companyId, envelope.attemptId]))
        .digest("hex");
      const response = await request("https://api.resend.com/emails", {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          authorization: `Bearer ${credential}`,
          "content-type": "application/json",
          "idempotency-key": `visit-ack/${key}`
        },
        body: JSON.stringify({
          from: envelope.sender,
          to: [envelope.recipient],
          reply_to: envelope.replyTo,
          subject: envelope.message.subject,
          text: envelope.message.text,
          html: envelope.message.html,
          attachments
        })
      });
      if (!response.ok) return null;
      const parsed = z
        .object({ id: z.uuid() })
        .safeParse(await response.json());
      return parsed.success ? { id: parsed.data.id } : null;
    }
  });
}
