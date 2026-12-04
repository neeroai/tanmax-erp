// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { createHmac } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

// The database boundary: the `company` row the URL names. The signature check,
// the payload schema, the item split and the route run for real.
const db = vi.hoisted(() => ({
  company: { id: "company-1" } as { id: string } | null
}));
vi.mock("@carbon/auth/client.server", () => ({
  getCarbonServiceRole: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: db.company, error: null })
    };
    return { from: () => query };
  }
}));
// The real payload code (the @carbon/jobs barrel pulls in Lingui macros that
// only compile under Vite's lingui plugin); `trigger` is the Inngest boundary.
vi.mock("@carbon/jobs", async () => {
  const webhooks =
    await import("../../../../../packages/jobs/src/inbox-webhooks");
  return {
    inboxWhatsappWebhookSchema: webhooks.inboxWhatsappWebhookSchema,
    whatsappInboxItems: webhooks.whatsappInboxItems,
    whatsappItemEventId: webhooks.whatsappItemEventId,
    trigger: vi.fn()
  };
});

import { trigger } from "@carbon/jobs";
import { action } from "./webhook.inbox-whatsapp.$companyId";

const SECRET = "app-secret-1";

const body = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [
    {
      changes: [
        {
          field: "messages",
          value: {
            metadata: { phone_number_id: "1001" },
            contacts: [{ wa_id: "5215512345678", profile: { name: "Ana" } }],
            messages: [
              {
                id: "wamid.1",
                from: "5215512345678",
                timestamp: "1764590400",
                type: "text",
                text: { body: "Hola" }
              }
            ],
            statuses: [{ id: "wamid.0", status: "delivered" }]
          }
        }
      ]
    }
  ]
});

const sign = (payload: string, secret = SECRET) =>
  `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;

function run(payload: string, signature?: string) {
  const headers = new Headers();
  if (signature !== undefined) headers.set("x-hub-signature-256", signature);
  const request = new Request(
    "http://localhost/api/webhook/inbox-whatsapp/company-1",
    {
      method: "POST",
      body: payload,
      headers
    }
  );
  return action({ request, params: { companyId: "company-1" } } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("INBOX_WHATSAPP_APP_SECRET", SECRET);
  db.company = { id: "company-1" };
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Inbox WhatsApp webhook", () => {
  it("queues one ingest per message and status, each with its wamid in the event id", async () => {
    expect(await run(body, sign(body))).toEqual({ success: true, items: 2 });
    expect(trigger).toHaveBeenCalledTimes(2);
    expect(
      vi.mocked(trigger).mock.calls.map(([name, , options]) => [name, options])
    ).toEqual([
      ["inbox-whatsapp-ingest", { id: "inbox-whatsapp:company-1:wa:wamid.1" }],
      [
        "inbox-whatsapp-ingest",
        { id: "inbox-whatsapp:company-1:wa:wamid.0:delivered" }
      ]
    ]);
    expect(vi.mocked(trigger).mock.calls[0]?.[1]).toMatchObject({
      companyId: "company-1",
      item: {
        kind: "message",
        phoneNumberId: "1001",
        wamid: "wamid.1",
        waId: "5215512345678",
        body: "Hola"
      }
    });
  });

  it.each([
    ["missing", undefined],
    ["signed with another secret", sign(body, "other")],
    ["not a sha256 digest", "sha256=zz"],
    ["without the prefix", sign(body).slice("sha256=".length)]
  ])(
    "refuses a signature that is %s with a bare 401",
    async (_name, signature) => {
      const result = await run(body, signature);
      expect(result).toMatchObject({
        init: { status: 401 },
        data: { success: false }
      });
      expect(trigger).not.toHaveBeenCalled();
    }
  );

  it("refuses a signature over another body", async () => {
    expect(await run(`${body} `, sign(body))).toMatchObject({
      init: { status: 401 }
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("fails closed with 401 when the app secret is not configured", async () => {
    vi.stubEnv("INBOX_WHATSAPP_APP_SECRET", "");
    expect(await run(body, sign(body))).toMatchObject({
      init: { status: 401 }
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("refuses a company id nobody has", async () => {
    db.company = null;
    expect(await run(body, sign(body))).toMatchObject({
      init: { status: 400 }
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("refuses a signed body that is not JSON with 400", async () => {
    expect(await run("nope", sign("nope"))).toMatchObject({
      init: { status: 400 }
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("answers 200 and queues nothing for another webhook object", async () => {
    const other = JSON.stringify({ object: "page", entry: [] });
    expect(await run(other, sign(other))).toEqual({
      success: true,
      ignored: true
    });
    expect(trigger).not.toHaveBeenCalled();
  });

  it("answers 500 when an ingest cannot be queued, so the gateway retries", async () => {
    vi.mocked(trigger).mockRejectedValueOnce(new Error("inngest down"));
    expect(await run(body, sign(body))).toMatchObject({
      init: { status: 500 }
    });
  });
});
