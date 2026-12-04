// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The database boundary: the `company` row the URL names. The signature check,
// the payload schema and the route run for real.
const db = vi.hoisted(() => ({
  company: { id: "company-1" } as { id: string } | null,
  error: null as { message: string } | null,
  updateError: null as { message: string } | null,
  updates: [] as Array<{
    table: string;
    values: Record<string, unknown>;
    filters: Array<{ op: string; col: string; val: unknown }>;
  }>
}));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: () => ({
    from: (table: string) => {
      if (table === "inboxMessage") {
        const filters: Array<{ op: string; col: string; val: unknown }> = [];
        let pendingValues: Record<string, unknown> = {};
        const builder = {
          update: (values: Record<string, unknown>) => {
            pendingValues = values;
            return builder;
          },
          eq: (col: string, val: unknown) => {
            filters.push({ op: "eq", col, val });
            return builder;
          },
          in: (col: string, val: unknown) => {
            filters.push({ op: "in", col, val });
            return builder;
          },
          select: async () => {
            db.updates.push({ table, values: pendingValues, filters });
            return {
              data: db.updateError ? null : [{ id: "im_1" }],
              error: db.updateError
            };
          }
        };
        return builder;
      }
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: db.company, error: db.error })
      };
      return query;
    }
  })
}));
// The real payload schema (the @carbon/jobs barrel pulls in Lingui macros that
// only compile under Vite's lingui plugin); `trigger` is the Inngest boundary.
vi.mock("@carbon/jobs", async () => ({
  inboxEmailWebhookSchema: (
    await import("../../../../../packages/jobs/src/inbox-webhooks")
  ).inboxEmailWebhookSchema,
  trigger: vi.fn()
}));

import { trigger } from "@carbon/jobs";
import { action } from "./webhook.inbox-email.$companyId";

const SECRET_B64 = "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const NOW_S = 1_790_000_000;

const body = JSON.stringify({
  type: "email.received",
  data: {
    email_id: "em_1",
    from: "Ana <ana@cliente.com>",
    to: ["ventas@acme.com"],
    received_for: ["ventas@acme.com"],
    message_id: "<abc@mail.cliente.com>",
    subject: "Quote"
  }
});

function sign(payload: string, id = "msg_1", ts = NOW_S, secret = SECRET_B64) {
  const mac = createHmac("sha256", Buffer.from(secret, "base64"))
    .update(`${id}.${ts}.${payload}`)
    .digest("base64");
  return `v1,${mac}`;
}

function run(
  payload: string,
  headers: Record<string, string> = {
    "svix-id": "msg_1",
    "svix-timestamp": String(NOW_S),
    "svix-signature": sign(payload)
  },
  companyId: string | undefined = "company-1"
) {
  const request = new Request(
    "http://localhost/api/webhook/inbox-email/company-1",
    {
      method: "POST",
      body: payload,
      headers: new Headers(headers)
    }
  );
  return action({ request, params: { companyId } } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(NOW_S * 1000);
  vi.stubEnv("INBOX_EMAIL_WEBHOOK_SECRET", `whsec_${SECRET_B64}`);
  db.company = { id: "company-1" };
  db.error = null;
  db.updateError = null;
  db.updates = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("Inbox email webhook", () => {
  it("queues the ingest of a signed email.received with the email id as event id", async () => {
    expect(await run(body)).toEqual({ success: true });
    expect(trigger).toHaveBeenCalledExactlyOnceWith(
      "inbox-email-ingest",
      {
        companyId: "company-1",
        emailId: "em_1",
        from: "Ana <ana@cliente.com>",
        to: ["ventas@acme.com"],
        cc: [],
        receivedFor: ["ventas@acme.com"],
        messageId: "<abc@mail.cliente.com>",
        subject: "Quote"
      },
      { id: "inbox-email:company-1:em_1" }
    );
  });

  it.each([
    ["no signature headers", {}],
    [
      "a signature of another body",
      {
        "svix-id": "msg_1",
        "svix-timestamp": String(NOW_S),
        "svix-signature": sign("{}")
      }
    ],
    [
      "a signature of another secret",
      {
        "svix-id": "msg_1",
        "svix-timestamp": String(NOW_S),
        "svix-signature": sign(
          body,
          "msg_1",
          NOW_S,
          "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"
        )
      }
    ],
    [
      "a delivery older than 5 minutes",
      {
        "svix-id": "msg_1",
        "svix-timestamp": String(NOW_S - 301),
        "svix-signature": sign(body, "msg_1", NOW_S - 301)
      }
    ]
  ])("refuses %s with a bare 401", async (_name, headers) => {
    const result = await run(body, headers);
    expect(result).toMatchObject({
      init: { status: 401 },
      data: { success: false }
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("fails closed with 401 when the signing secret is not configured", async () => {
    vi.stubEnv("INBOX_EMAIL_WEBHOOK_SECRET", "");
    const result = await run(body);
    expect(result).toMatchObject({ init: { status: 401 } });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("refuses a company id nobody has, after the signature", async () => {
    db.company = null;
    const result = await run(body);
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("answers 500 when the company cannot be read", async () => {
    db.error = { message: "down" };
    expect(await run(body)).toMatchObject({ init: { status: 500 } });
    expect(trigger).not.toHaveBeenCalled();
  });

  it.each([
    ["a body that is not JSON", "not json"],
    [
      "a payload without the email id",
      JSON.stringify({ type: "email.received", data: { from: "a@b.com" } })
    ]
  ])("refuses %s with 400", async (_name, payload) => {
    const result = await run(payload, {
      "svix-id": "msg_1",
      "svix-timestamp": String(NOW_S),
      "svix-signature": sign(payload)
    });
    expect(result).toMatchObject({ init: { status: 400 } });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("answers 200 and queues nothing for another event type even without email_id/from", async () => {
    const other = JSON.stringify({
      type: "domain.updated",
      data: { id: "dom_1" }
    });
    const result = await run(other, {
      "svix-id": "msg_1",
      "svix-timestamp": String(NOW_S),
      "svix-signature": sign(other)
    });
    expect(result).toEqual({ success: true, ignored: true });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("marks matching outbound message Failed on email.bounced and returns 200", async () => {
    const bounced = JSON.stringify({
      type: "email.bounced",
      data: {
        email_id: "em_out_1",
        bounce: { message: "550 5.1.1 User unknown" }
      }
    });
    const result = await run(bounced, {
      "svix-id": "msg_1",
      "svix-timestamp": String(NOW_S),
      "svix-signature": sign(bounced)
    });
    expect(result).toEqual({ success: true });
    expect(trigger).not.toHaveBeenCalled();
    expect(db.updates).toEqual([
      {
        table: "inboxMessage",
        values: {
          deliveryStatus: "Failed",
          deliveryError: "550 5.1.1 User unknown"
        },
        filters: [
          { op: "eq", col: "companyId", val: "company-1" },
          { op: "eq", col: "externalId", val: "em_out_1" },
          { op: "eq", col: "direction", val: "Outbound" },
          { op: "in", col: "deliveryStatus", val: ["Sending", "Sent"] }
        ]
      }
    ]);
  });

  it("marks matching outbound message Failed on email.complained and returns 200", async () => {
    const complained = JSON.stringify({
      type: "email.complained",
      data: { email_id: "em_out_2" }
    });
    const result = await run(complained, {
      "svix-id": "msg_1",
      "svix-timestamp": String(NOW_S),
      "svix-signature": sign(complained)
    });
    expect(result).toEqual({ success: true });
    expect(trigger).not.toHaveBeenCalled();
    expect(db.updates[0]).toMatchObject({
      values: {
        deliveryStatus: "Failed",
        deliveryError: "Recipient marked email as spam"
      }
    });
  });

  it("answers 500 when recording a bounce fails, so Resend retries", async () => {
    db.updateError = { message: "db down" };
    const bounced = JSON.stringify({
      type: "email.bounced",
      data: { email_id: "em_out_3" }
    });
    const result = await run(bounced, {
      "svix-id": "msg_1",
      "svix-timestamp": String(NOW_S),
      "svix-signature": sign(bounced)
    });
    expect(result).toMatchObject({ init: { status: 500 } });
  });

  it("answers 500 when the ingest cannot be queued, so Resend retries", async () => {
    vi.mocked(trigger).mockRejectedValueOnce(new Error("inngest down"));
    expect(await run(body)).toMatchObject({ init: { status: 500 } });
  });
});
