// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { getEnv } from "@carbon/env";
import {
  inboxWhatsappWebhookSchema,
  trigger,
  whatsappInboxItems,
  whatsappItemEventId
} from "@carbon/jobs";
import { verifyMetaSignature } from "@carbon/lib/inbox-signature.server";
import { getLogger } from "@carbon/logger";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";

// Needs node:crypto for the constant-time HMAC comparison.
export const config = { runtime: "nodejs" };

const logger = getLogger("erp", "webhook", "inbox-whatsapp");

/**
 * Meta's WhatsApp webhooks as the gateway (api-neero) forwards them, byte for
 * byte with Meta's `x-hub-signature-256` (point the gateway at
 * `/api/webhook/inbox-whatsapp/<companyId>`). The signature is checked over the
 * raw body first: no app secret, no header or a bad signature is a bare 401 and
 * nothing is read or written. Each message and each status becomes one ingest
 * job, with the wamid in its event id so Meta's redeliveries are one run.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { companyId } = params;

  const delivery = { companyId };
  const reject = (reason: string, details?: Record<string, unknown>) => {
    logger.warning("Inbox WhatsApp webhook: 400", {
      ...delivery,
      reason,
      ...details
    });
    return data({ success: false, reason, ...details }, { status: 400 });
  };

  if (!companyId) {
    return reject("No company id in the webhook URL");
  }

  // Raw body FIRST: the signature covers the exact bytes, not re-serialized JSON.
  const body = await request.text();

  const secret = getEnv("INBOX_WHATSAPP_APP_SECRET");
  if (!secret) {
    logger.error(
      "Inbox WhatsApp webhook: INBOX_WHATSAPP_APP_SECRET is not set",
      delivery
    );
    return data({ success: false }, { status: 401 });
  }
  if (
    !verifyMetaSignature(
      body,
      request.headers.get("x-hub-signature-256"),
      secret
    )
  ) {
    logger.warning("Inbox WhatsApp webhook rejected: bad signature", delivery);
    return data({ success: false }, { status: 401 });
  }

  const company = await getCarbonServiceRole()
    .from("company")
    .select("id")
    .eq("id", companyId)
    .maybeSingle();
  if (company.error) {
    logger.error("Inbox WhatsApp webhook: company query failed", {
      ...delivery,
      error: company.error
    });
    return data({ success: false }, { status: 500 });
  }
  if (!company.data) {
    return reject(
      "No company has this id: check the company id in the webhook URL"
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return reject("The body is not JSON", { bodyLength: body.length });
  }
  const parsed = inboxWhatsappWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return reject("The payload does not match the expected shape", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    });
  }
  if (parsed.data.object !== "whatsapp_business_account") {
    logger.info("Inbox WhatsApp webhook: ignored", {
      ...delivery,
      object: parsed.data.object
    });
    return { success: true, ignored: true };
  }

  const items = whatsappInboxItems(parsed.data);
  try {
    await Promise.all(
      items.map((item) =>
        trigger(
          "inbox-whatsapp-ingest",
          { companyId, item },
          { id: `inbox-whatsapp:${companyId}:${whatsappItemEventId(item)}` }
        )
      )
    );
    logger.info("Inbox WhatsApp webhook: accepted", {
      ...delivery,
      items: items.length
    });
    return { success: true, items: items.length };
  } catch (error) {
    logger.error("Inbox WhatsApp webhook: failed to queue the ingest", {
      ...delivery,
      items: items.length,
      error
    });
    return data({ success: false }, { status: 500 });
  }
}
