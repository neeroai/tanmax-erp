// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  inboxSocialWebhookSchema,
  socialInboxItems,
  socialItemEventId
} from "./inbox-social-webhooks";
import {
  isMetaFileUrl,
  planSocialSends,
  SOCIAL_CLOSED_MESSAGE,
  SOCIAL_PERSON_ONLY_MESSAGE,
  socialInteractive,
  socialWindow,
  splitSocialText
} from "./inngest/functions/tasks/inbox-social";

const items = (object: string, messaging: object[], id = "acc1") =>
  socialInboxItems(
    inboxSocialWebhookSchema.parse({ object, entry: [{ id, messaging }] })
  );
const from = {
  sender: { id: "p1" },
  recipient: { id: "acc1" },
  timestamp: 1764590400000
};

describe("Instagram and Messenger webhook", () => {
  it("reads a text message of each channel", () => {
    const message = { ...from, message: { mid: "m1", text: "Hola" } };
    expect(items("instagram", [message])).toEqual([
      {
        channel: "Instagram",
        accountId: "acc1",
        contactId: "p1",
        mid: "m1",
        echo: false,
        body: "Hola",
        sentAt: "2025-12-01T12:00:00.000Z",
        files: [],
        replyOptionId: null,
        origin: null
      }
    ]);
    expect(items("page", [message])[0]?.channel).toBe("Messenger");
    expect(items("user", [message])).toEqual([]);
  });

  it("keeps the files and reads what was shared as one line", () => {
    const [item] = items("instagram", [
      {
        ...from,
        message: {
          mid: "m1",
          attachments: [
            { type: "image", payload: { url: "https://a.fbcdn.net/x" } },
            {
              type: "file",
              payload: { url: "https://cdn.fbsbx.com/v/plano%201.pdf?a=1" }
            },
            { type: "share", payload: { url: "https://instagram.com/p/1" } }
          ]
        }
      }
    ]);
    expect(item?.files.map((f) => f.name)).toEqual([
      "imagen.jpg",
      "plano 1.pdf"
    ]);
    expect(item?.body).toBe("Compartió: share https://instagram.com/p/1");
  });

  it("reads a tapped button and an ad", () => {
    expect(
      items("page", [
        {
          ...from,
          message: {
            mid: "m1",
            text: "Sí",
            quick_reply: { payload: "option:1" }
          }
        },
        {
          ...from,
          postback: {
            mid: "m2",
            title: "Empezar",
            payload: "menu",
            referral: { source: "ADS", ad_id: 77 }
          }
        }
      ])
    ).toMatchObject([
      { replyOptionId: "option:1" },
      {
        mid: "m2",
        body: "Empezar",
        replyOptionId: "menu",
        origin: { source_type: "ad", source_id: "77" }
      }
    ]);
  });

  it("takes a reply written outside the Inbox and drops its own echo", () => {
    const echo = (message: object) => ({
      sender: { id: "acc1" },
      recipient: { id: "p1" },
      timestamp: 1764590400000,
      message: { is_echo: true, ...message }
    });
    expect(
      items("page", [
        echo({ mid: "m1", text: "Desde la página" }),
        echo({ mid: "m2", text: "Nuestra", metadata: "inbox:token" })
      ])
    ).toMatchObject([{ mid: "m1", echo: true, contactId: "p1" }]);
  });

  it("ignores deleted, read, delivery and reaction events", () => {
    expect(
      items("instagram", [
        { ...from, message: { mid: "m1", is_deleted: true } },
        { ...from, read: { mid: "m1" } },
        { ...from, delivery: { watermark: 1 } },
        { ...from, reaction: { mid: "m1", emoji: "x" } }
      ])
    ).toEqual([]);
  });

  it("gives a redelivery the same event id", () => {
    const message = { ...from, message: { mid: "m1", text: "Hola" } };
    const [a] = items("page", [message]);
    const [b] = items("page", [message]);
    expect(a && b && socialItemEventId(a) === socialItemEventId(b)).toBe(true);
  });
});

describe("until when a reply may leave", () => {
  it.each([
    ["2026-12-02T10:00:00Z", "open"],
    ["2026-12-01T11:00:00Z", "person"],
    ["2026-11-25T11:00:01Z", "person"],
    ["2026-11-25T10:59:59Z", "closed"],
    [null, "closed"]
  ])("a last message at %s is %s", (last, expected) => {
    expect(socialWindow(last, "2026-12-02T11:00:00Z")).toBe(expected);
  });

  const reply = {
    channel: "Messenger" as const,
    body: "Hola",
    interactive: null,
    attachments: [],
    byAgent: false
  };

  it("marks a person's reply after 24 hours and refuses the agent's", () => {
    expect(planSocialSends({ ...reply, window: "open" })).toMatchObject({
      asPerson: false
    });
    expect(planSocialSends({ ...reply, window: "person" })).toMatchObject({
      asPerson: true
    });
    expect(
      planSocialSends({ ...reply, window: "person", byAgent: true })
    ).toEqual({ error: SOCIAL_PERSON_ONLY_MESSAGE });
    expect(planSocialSends({ ...reply, window: "closed" })).toEqual({
      error: SOCIAL_CLOSED_MESSAGE
    });
  });

  it("sends the text first and each file on its own", () => {
    const file = (name: string, contentType: string, size = 10) => ({
      name,
      contentType,
      size
    });
    expect(
      planSocialSends({
        ...reply,
        attachments: [
          file("a.jpg", "image/jpeg"),
          file("b.pdf", "application/pdf")
        ],
        window: "open"
      })
    ).toEqual({
      asPerson: false,
      sends: [
        { type: "text", text: "Hola", quickReplies: [] },
        { type: "file", kind: "image", attachment: 0 },
        { type: "file", kind: "file", attachment: 1 }
      ]
    });
    expect(
      planSocialSends({
        ...reply,
        attachments: [file("big.png", "image/png", 9 * 1024 * 1024)],
        window: "open"
      })
    ).toEqual({ error: "The image big.png is over 8 MB." });
    expect(planSocialSends({ ...reply, body: " ", window: "open" })).toEqual({
      error: "The reply is empty."
    });
  });

  it("refuses file attachments on Instagram and enforces 25 MB media cap", () => {
    const file = (
      name: string,
      contentType: string,
      size: number | null = 10
    ) => ({
      name,
      contentType,
      size
    });
    expect(
      planSocialSends({
        ...reply,
        channel: "Instagram",
        attachments: [file("quote.pdf", "application/pdf")],
        window: "open"
      })
    ).toEqual({
      error: "Instagram does not support file attachments (quote.pdf)."
    });
    expect(
      planSocialSends({
        ...reply,
        channel: "Instagram",
        attachments: [file("clip.mp4", "video/mp4", 26 * 1024 * 1024)],
        window: "open"
      })
    ).toEqual({
      error: "The file clip.mp4 is over 25 MB."
    });
    expect(
      planSocialSends({
        ...reply,
        channel: "Messenger",
        attachments: [file("big.pdf", "application/pdf", 26 * 1024 * 1024)],
        window: "open"
      })
    ).toEqual({
      error: "The file big.pdf is over 25 MB."
    });
  });
});

describe("what one reply becomes", () => {
  it("cuts a long text at a space, by the limit of each channel", () => {
    const text = `${"á".repeat(400)} ${"b".repeat(300)}`;
    expect(splitSocialText("Messenger", text)).toEqual([text]);
    const parts = splitSocialText("Instagram", text);
    expect(parts).toEqual(["á".repeat(400), "b".repeat(300)]);
    const solid = splitSocialText("Messenger", "x".repeat(4500));
    expect(solid.map((p) => p.length)).toEqual([2000, 2000, 500]);
  });

  it("turns the agent's menus into quick replies and its link into text", () => {
    expect(
      socialInteractive({
        type: "list",
        body: { text: "¿Qué buscas?" },
        action: {
          sections: [
            { rows: [{ id: "option:1", title: "Un título muy largo de más" }] }
          ]
        }
      })
    ).toEqual({
      text: "¿Qué buscas?",
      quickReplies: [
        {
          content_type: "text",
          title: "Un título muy largo ",
          payload: "option:1"
        }
      ]
    });
    expect(
      socialInteractive({
        type: "cta_url",
        body: { text: "Míralo" },
        action: { parameters: { url: "https://example.com" } }
      })
    ).toEqual({ text: "Míralo\nhttps://example.com", quickReplies: [] });
  });
});

describe("where a customer's file may come from", () => {
  it.each([
    ["https://scontent.xx.fbcdn.net/a.jpg", true],
    ["https://lookaside.fbsbx.com/ig?id=1", true],
    ["http://scontent.xx.fbcdn.net/a.jpg", false],
    ["https://fbcdn.net.evil.example/a.jpg", false],
    ["https://evilfbcdn.net/a.jpg", false],
    ["https://127.0.0.1/a.jpg", false],
    ["https://a.fbcdn.net:8443/a.jpg", false],
    ["not a url", false]
  ])("%s → %s", (url, expected) => {
    expect(isMetaFileUrl(url)).toBe(expected);
  });
});
