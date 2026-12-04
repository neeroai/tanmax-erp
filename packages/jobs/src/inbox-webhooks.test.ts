// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  fileNameWithExtension,
  inboxEmailWebhookSchema,
  inboxWhatsappWebhookSchema,
  whatsappBody,
  whatsappInboxItems,
  whatsappItemEventId
} from "./inbox-webhooks";

const webhook = (value: Record<string, unknown>) =>
  inboxWhatsappWebhookSchema.parse({
    object: "whatsapp_business_account",
    entry: [{ changes: [{ field: "messages", value }] }]
  });

const meta = { phone_number_id: "1001" };

describe("inboxEmailWebhookSchema", () => {
  it("accepts Resend's email.received with optional lists missing", () => {
    expect(
      inboxEmailWebhookSchema.safeParse({
        type: "email.received",
        data: { email_id: "em_1", from: "Ana <ana@c.com>" }
      }).success
    ).toBe(true);
  });

  it.each([
    ["no email id", { type: "email.received", data: { from: "a@b.com" } }],
    [
      "an empty email id",
      { type: "email.received", data: { email_id: "", from: "a@b.com" } }
    ],
    ["no sender", { type: "email.received", data: { email_id: "em_1" } }],
    ["no data", { type: "email.received" }]
  ])("refuses %s", (_name, body) => {
    expect(inboxEmailWebhookSchema.safeParse(body).success).toBe(false);
  });
});

describe("whatsappInboxItems", () => {
  it("turns a text message into one item with its contact and instant", () => {
    const items = whatsappInboxItems(
      webhook({
        metadata: meta,
        contacts: [{ wa_id: "5215512345678", profile: { name: " Ana " } }],
        messages: [
          {
            id: "wamid.1",
            from: "5215512345678",
            timestamp: "1764590400",
            type: "text",
            text: { body: "Hola" }
          }
        ]
      })
    );
    expect(items).toEqual([
      {
        kind: "message",
        phoneNumberId: "1001",
        wamid: "wamid.1",
        waId: "5215512345678",
        contactName: "Ana",
        type: "text",
        body: "Hola",
        sentAt: "2025-12-01T12:00:00.000Z",
        media: null,
        origin: null
      }
    ]);
  });

  it.each([
    ["button_reply", { button_reply: { id: "option:o1", title: "Cotizar" } }],
    ["list_reply", { list_reply: { id: "option:o1", title: "Cotizar" } }]
  ])("keeps the tapped option of a %s", (_name, interactive) => {
    const [item] = whatsappInboxItems(
      webhook({
        metadata: meta,
        messages: [
          { id: "wamid.9", from: "52155", type: "interactive", interactive }
        ]
      })
    );
    expect(item).toMatchObject({ body: "Cotizar", replyOptionId: "option:o1" });
  });

  it("names a voice note's media and gives it the extension its type implies", () => {
    const [item] = whatsappInboxItems(
      webhook({
        metadata: meta,
        messages: [
          {
            id: "wamid.2",
            from: "52155",
            type: "audio",
            audio: { id: "m1", mime_type: "audio/ogg; codecs=opus" }
          }
        ]
      })
    );
    expect(item).toMatchObject({
      body: null,
      sentAt: null,
      media: {
        id: "m1",
        mimeType: "audio/ogg; codecs=opus",
        fileName: "audio.ogg"
      }
    });
  });

  it("keeps a document's own name and a photo's caption as the body", () => {
    const items = whatsappInboxItems(
      webhook({
        metadata: meta,
        messages: [
          {
            id: "d",
            from: "52155",
            type: "document",
            document: {
              id: "m2",
              filename: "plan.pdf",
              mime_type: "application/pdf"
            }
          },
          {
            id: "i",
            from: "52155",
            type: "image",
            image: { id: "m3", mime_type: "image/jpeg", caption: "mira" }
          }
        ]
      })
    );
    expect(
      items.map((i) =>
        i.kind === "message" ? [i.body, i.media?.fileName] : null
      )
    ).toEqual([
      [null, "plan.pdf"],
      ["mira", "imagen.jpeg"]
    ]);
  });

  it("drops a message with no id or no sender, and uses Meta's user id for a hidden number", () => {
    const items = whatsappInboxItems(
      webhook({
        metadata: meta,
        contacts: [{ user_id: "BSUID.9" }],
        messages: [
          { from: "5215", type: "text", text: { body: "no id" } },
          { id: "w1", type: "text", text: { body: "hidden number" } }
        ]
      })
    );
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ wamid: "w1", waId: "BSUID.9" });
  });

  it("turns statuses into items with Meta's first error", () => {
    expect(
      whatsappInboxItems(
        webhook({
          metadata: meta,
          statuses: [
            { id: "wamid.9", status: "delivered" },
            {
              id: "wamid.8",
              status: "failed",
              errors: [{ code: 131047, title: "Re-engagement message" }]
            },
            { status: "sent" }
          ]
        })
      )
    ).toEqual([
      {
        kind: "status",
        phoneNumberId: "1001",
        wamid: "wamid.9",
        status: "delivered",
        errorCode: null,
        errorText: null
      },
      {
        kind: "status",
        phoneNumberId: "1001",
        wamid: "wamid.8",
        status: "failed",
        errorCode: 131047,
        errorText: "Re-engagement message"
      }
    ]);
  });

  it("carries the ad referral a first message arrives with, without click ids", () => {
    const [item] = whatsappInboxItems(
      webhook({
        metadata: meta,
        messages: [
          {
            id: "w1",
            from: "52155",
            type: "text",
            text: { body: "precio?" },
            referral: {
              source_type: "ad",
              source_url: "https://fb.me/x",
              headline: "Brackets"
            }
          }
        ]
      })
    );
    expect(item).toMatchObject({
      origin: {
        source_type: "ad",
        source_url: "https://fb.me/x",
        source_id: null,
        headline: "Brackets"
      }
    });
  });

  it.each([
    [
      "a change that is not messages",
      {
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "account_update",
                value: {
                  metadata: meta,
                  messages: [{ id: "w", from: "1", type: "text" }]
                }
              }
            ]
          }
        ]
      }
    ],
    [
      "a value with no phone number id",
      {
        object: "whatsapp_business_account",
        entry: [
          {
            changes: [
              {
                field: "messages",
                value: { messages: [{ id: "w", from: "1", type: "text" }] }
              }
            ]
          }
        ]
      }
    ],
    ["no entries", { object: "whatsapp_business_account" }]
  ])("returns nothing for %s", (_name, body) => {
    expect(whatsappInboxItems(inboxWhatsappWebhookSchema.parse(body))).toEqual(
      []
    );
  });

  it("gives a message and each of its statuses their own event id", () => {
    const [message, sent, delivered] = whatsappInboxItems(
      webhook({
        metadata: meta,
        messages: [
          { id: "w1", from: "52155", type: "text", text: { body: "x" } }
        ],
        statuses: [
          { id: "w1", status: "sent" },
          { id: "w1", status: "delivered" }
        ]
      })
    );
    expect(
      [message, sent, delivered].map((i) => i && whatsappItemEventId(i))
    ).toEqual(["wa:w1", "wa:w1:sent", "wa:w1:delivered"]);
  });
});

describe("whatsappBody", () => {
  it.each([
    [{ type: "text", text: { body: "Hola" } }, "Hola"],
    [{ type: "button", button: { text: "Sí", payload: "yes" } }, "Sí"],
    [
      {
        type: "interactive",
        interactive: { button_reply: { title: "Cotizar" } }
      },
      "Cotizar"
    ],
    [
      {
        type: "interactive",
        interactive: { list_reply: { title: "Opción 2" } }
      },
      "Opción 2"
    ],
    [
      {
        type: "interactive",
        interactive: { nfm_reply: { response_json: '{"resumen":"40 piezas"}' } }
      },
      "Formulario de WhatsApp: 40 piezas"
    ],
    [
      {
        type: "interactive",
        interactive: { nfm_reply: { response_json: "not json" } }
      },
      "Formulario de WhatsApp enviado"
    ],
    [
      {
        type: "location",
        location: {
          name: "Planta",
          address: "Calle 1",
          latitude: 19.4,
          longitude: -99.1
        }
      },
      "Ubicación: Planta, Calle 1 (19.4, -99.1)"
    ],
    [
      { type: "location", location: { latitude: 1, longitude: 2 } },
      "Ubicación: (1, 2)"
    ],
    [{ type: "reaction", reaction: { emoji: "👍" } }, "Reaccionó 👍"],
    [
      { type: "contacts", contacts: [{ name: { formatted_name: "Luis" } }] },
      "Contacto compartido: Luis"
    ],
    [{ type: "order" }, "[Mensaje de WhatsApp no soportado: order]"],
    [{}, "[Mensaje de WhatsApp no soportado: sin tipo]"]
  ])("reads %j as %j", (message, expected) => {
    expect(whatsappBody(message)).toBe(expected);
  });
});

describe("fileNameWithExtension", () => {
  it.each([
    ["foto", "image/png", "foto.png"],
    ["foto.png", "image/png", "foto.png"],
    ["nota", "audio/ogg; codecs=opus", "nota.ogg"],
    ["archivo", "application/x-unknown", "archivo"],
    ["archivo", null, "archivo"]
  ])("names %s of type %s as %s", (name, type, expected) => {
    expect(fileNameWithExtension(name, type)).toBe(expected);
  });
});
