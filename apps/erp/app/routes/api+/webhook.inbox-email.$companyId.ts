// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { getCarbonServiceRole } from "@carbon/auth/client.server";
import { getEnv } from "@carbon/env";
import { inboxEmailWebhookSchema, trigger } from "@carbon/jobs";
import { verifySvixSignature } from "@carbon/lib/inbox-signature.server";
import { getLogger } from "@carbon/logger";
import type { ActionFunctionArgs } from "react-router";
import { data } from "react-router";
import { z } from "zod";
import { recordEmailDeliveryFailure } from "~/modules/inbox/inbox.service";

// Needs node:crypto for the constant-time HMAC comparison.
export const config = { runtime: "nodejs" };

const logger = getLogger("erp", "webhook", "inbox-email");

const resendEventTypeSchema = z.object({ type: z.string() });

const resendBounceSchema = z.object({
  type: z.enum(["email.bounced", "email.complained"]),
  data: z.object({
    email_id: z.string().min(1),
    bounce: z
      .object({
        message: z.string().optional(),
        type: z.string().optional(),
        subType: z.string().optional()
      })
      .optional()
  })
});

/**
 * Resend's `email.received` for a company's inbox (point the Resend inbound
 * webhook at `/api/webhook/inbox-email/<companyId>`). The Svix signature is
 * checked over the raw body before anything is parsed: no secret, no headers
 * or a bad signature is a bare 401 and nothing is read or written. A good
 * delivery answers 200 as soon as the ingest job is queued (the job fetches the
 * mail and its files); only a failure to queue answers 500, so Resend retries.
 */
export async function action({ request, params }: ActionFunctionArgs) {
  const { companyId } = params;

  const delivery = { companyId, svixId: request.headers.get("svix-id") };
  const reject = (reason: string, details?: Record<string, unknown>) => {
    logger.warning("Inbox email webhook: 400", {
      ...delivery,
      reason,
      ...details
    });
    return data({ success: false, reason, ...details }, { status: 400 });
  };

  if (!companyId) {
    return reject("No company id in the webhook URL");
  }

  // Raw body FIRST: the signature covers the exact bytes.
  const body = await request.text();

  const secret = getEnv("INBOX_EMAIL_WEBHOOK_SECRET");
  if (!secret) {
    logger.error("Inbox email webhook: INBOX_EMAIL_WEBHOOK_SECRET is not set", {
      ...delivery
    });
    return data({ success: false }, { status: 401 });
  }
  const signed = verifySvixSignature(
    body,
    {
      id: request.headers.get("svix-id"),
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature")
    },
    secret,
    Date.now() / 1000
  );
  if (!signed) {
    logger.warning("Inbox email webhook rejected: bad signature", delivery);
    return data({ success: false }, { status: 401 });
  }

  const company = await getCarbonServiceRole()
    .from("company")
    .select("id")
    .eq("id", companyId)
    .maybeSingle();
  if (company.error) {
    logger.error("Inbox email webhook: company query failed", {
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
  const baseEvent = resendEventTypeSchema.safeParse(payload);
  if (!baseEvent.success) {
    return reject("The payload does not match the expected shape", {
      issues: baseEvent.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  if (
    baseEvent.data.type === "email.bounced" ||
    baseEvent.data.type === "email.complained"
  ) {
    const bounce = resendBounceSchema.safeParse(payload);
    if (!bounce.success) {
      logger.warning("Inbox email webhook: ignored malformed bounce", {
        ...delivery,
        type: baseEvent.data.type
      });
      return { success: true, ignored: true };
    }
    const reason =
      baseEvent.data.type === "email.complained"
        ? "Recipient marked email as spam"
        : bounce.data.data.bounce?.message?.trim() ||
          [bounce.data.data.bounce?.type, bounce.data.data.bounce?.subType]
            .filter(Boolean)
            .join(": ") ||
          "Email bounced";
    const { error } = await recordEmailDeliveryFailure(
      getCarbonServiceRole(),
      companyId,
      bounce.data.data.email_id,
      reason
    );
    if (error) {
      logger.error("Inbox email webhook: failed to mark bounced email", {
        ...delivery,
        type: baseEvent.data.type,
        emailId: bounce.data.data.email_id,
        error
      });
      return data({ success: false }, { status: 500 });
    }
    logger.info("Inbox email webhook: delivery failure recorded", {
      ...delivery,
      type: baseEvent.data.type,
      emailId: bounce.data.data.email_id
    });
    return { success: true };
  }

  // Resend sends every event type the webhook subscribes to; only a received
  // email is an inbox message. The rest get a 200: Resend disables a webhook
  // that keeps failing.
  if (baseEvent.data.type !== "email.received") {
    logger.info("Inbox email webhook: ignored", {
      ...delivery,
      type: baseEvent.data.type
    });
    return { success: true, ignored: true };
  }

  const parsed = inboxEmailWebhookSchema.safeParse(payload);
  if (!parsed.success) {
    return reject("The payload does not match the expected shape", {
      issues: parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message
      }))
    });
  }

  const mail = parsed.data.data;
  try {
    await trigger(
      "inbox-email-ingest",
      {
        companyId,
        emailId: mail.email_id,
        from: mail.from,
        to: mail.to ?? [],
        cc: mail.cc ?? [],
        receivedFor: mail.received_for ?? [],
        messageId: mail.message_id ?? null,
        subject: mail.subject ?? null
      },
      // One run per email and company: a redelivery is the same event.
      { id: `inbox-email:${companyId}:${mail.email_id}` }
    );
    logger.info("Inbox email webhook: accepted", {
      ...delivery,
      emailId: mail.email_id
    });
    return { success: true };
  } catch (error) {
    logger.error("Inbox email webhook: failed to queue the ingest", {
      ...delivery,
      emailId: mail.email_id,
      error
    });
    return data({ success: false }, { status: 500 });
  }
}
