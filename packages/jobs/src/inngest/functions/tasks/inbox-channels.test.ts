// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  appendSignature,
  appendSignatureHtml,
  attachmentStoragePath,
  buildThreadHeaders,
  citedContentId,
  classifyEmailParties,
  classifySendFailure,
  cleanSignature,
  displayName,
  emailAddress,
  emailDedupeKey,
  formatFromAddress,
  htmlToText,
  isNoiseEmail,
  isWhatsappWindowOpen,
  type ListedAttachment,
  MAX_INBOUND_ATTACHMENT_BYTES,
  normalizeHeaders,
  normalizeMessageId,
  outboundAttachmentsFit,
  parseIdList,
  pickThreadConversation,
  planInboundAttachments,
  planWhatsappSends,
  recipientLists,
  replySubject,
  routeEmailAccount,
  sendIdempotencyKey,
  textToHtml,
  threadLookupIds,
  WINDOW_CLOSED_MESSAGE,
  whatsappMediaKind,
  whatsappStatusUpdate
} from "./inbox-channels";

describe("addresses and ids", () => {
  it.each([
    ["Ana Pérez <Ana@Acme.COM>", "ana@acme.com"],
    ["ana@acme.com", "ana@acme.com"],
    ['"Pérez, Ana" <ana@acme.com>', "ana@acme.com"],
    ["no address here", null],
    [null, null]
  ])("reads the address of %s", (raw, expected) => {
    expect(emailAddress(raw)).toBe(expected);
  });

  it.each([
    ["Ana Pérez <ana@acme.com>", "Ana Pérez"],
    ['"Ana" <ana@acme.com>', "Ana"],
    ["ana@acme.com", null],
    ["<ana@acme.com>", null]
  ])("reads the name of %s", (raw, expected) => {
    expect(displayName(raw)).toBe(expected);
  });

  it.each([
    ["<ABC@Mail.Example.com>", "abc@mail.example.com"],
    ["  <<abc@x>>  ", "abc@x"],
    ["", null],
    [null, null]
  ])("normalizes the Message-ID %s", (raw, expected) => {
    expect(normalizeMessageId(raw)).toBe(expected);
  });

  it("splits References on brackets or on whitespace, normalized and in order", () => {
    expect(parseIdList("<A@x>\n <b@x>  <C@x>")).toEqual(["a@x", "b@x", "c@x"]);
    expect(parseIdList("a@x b@x")).toEqual(["a@x", "b@x"]);
    expect(parseIdList(null)).toEqual([]);
  });

  it("joins a repeated header and lowercases the names", () => {
    expect(
      normalizeHeaders({
        "Message-ID": "<a@x>",
        Received: ["one", "two"],
        Empty: null
      })
    ).toEqual({ "message-id": "<a@x>", received: "one two", empty: "" });
  });

  it("dedupes on the Message-ID, else on the provider's email id", () => {
    expect(emailDedupeKey("<ABC@x>", "em_1")).toBe("abc@x");
    expect(emailDedupeKey(null, "em_1")).toBe("resend:em_1");
    expect(emailDedupeKey("<>", "em_1")).toBe("resend:em_1");
  });
});

describe("isNoiseEmail", () => {
  const mail = (
    overrides: Partial<Parameters<typeof isNoiseEmail>[0]> = {}
  ) => ({
    from: "ana@acme.com",
    subject: "Quote for 40 brackets",
    headers: {},
    ...overrides
  });

  it("keeps a person's mail", () => {
    expect(isNoiseEmail(mail())).toBe(false);
  });

  it.each([
    "noreply@shop.com",
    "no-reply@shop.com",
    "do-not-reply@shop.com",
    "mailer-daemon@mx.google.com",
    "postmaster@acme.com",
    "bounces+123@mg.acme.com",
    "newsletter@acme.com",
    "notificaciones@acme.com",
    "alerts@acme.com"
  ])("treats the sender %s as noise", (from) => {
    expect(isNoiseEmail(mail({ from }))).toBe(true);
  });

  it("does not take a person whose name only starts like a system sender", () => {
    expect(isNoiseEmail(mail({ from: "noreplyfan@acme.com" }))).toBe(false);
  });

  it.each([
    [{ "auto-submitted": "auto-generated" }, true],
    [{ "auto-submitted": "auto-replied" }, true],
    [{ "auto-submitted": "no" }, false],
    [{ precedence: "bulk" }, true],
    [{ precedence: "list" }, true],
    [{ precedence: "junk" }, true],
    [{ precedence: "first-class" }, false],
    [{ "list-unsubscribe": "<mailto:u@x>" }, true]
  ])("reads the headers %j as noise = %s", (headers, expected) => {
    expect(isNoiseEmail(mail({ headers }))).toBe(expected);
  });

  it.each([
    "Delivery Status Notification (Failure)",
    "Undeliverable: your quote"
  ])("treats the subject %s as noise", (subject) => {
    expect(isNoiseEmail(mail({ subject }))).toBe(true);
  });

  it("treats a calendar invitation with only calendar parts as noise", () => {
    expect(
      isNoiseEmail(
        mail({
          subject: "Invitation: Review @ Tue Dec 8 (GMT-6) (ana@acme.com)",
          attachments: [{ name: "invite.ics", contentType: "text/calendar" }]
        })
      )
    ).toBe(true);
  });

  it("keeps an invitation that also carries a PDF", () => {
    expect(
      isNoiseEmail(
        mail({
          subject: "Invitation: Review @ Tue Dec 8 (GMT-6) (ana@acme.com)",
          attachments: [
            { name: "invite.ics", contentType: "text/calendar" },
            { name: "drawing.pdf", contentType: "application/pdf" }
          ]
        })
      )
    ).toBe(false);
  });

  it("keeps a person's mail that starts with the word Invitation", () => {
    expect(
      isNoiseEmail(mail({ subject: "Invitation to quote: 40 brackets" }))
    ).toBe(false);
  });

  it("never takes Gmail's forwarding confirmation as noise", () => {
    expect(
      isNoiseEmail(
        mail({
          from: "forwarding-noreply@google.com",
          headers: { "auto-submitted": "auto-generated" }
        })
      )
    ).toBe(false);
  });
});

describe("routeEmailAccount", () => {
  const accounts = ["Ventas@Acme.com", "soporte@acme.com"];

  it("uses received_for before to and cc, answering with the account's own spelling", () => {
    expect(
      routeEmailAccount(
        { receivedFor: ["ventas@acme.com"], to: ["soporte@acme.com"], cc: [] },
        accounts
      )
    ).toBe("Ventas@Acme.com");
  });

  it("falls back to to, then cc, when received_for is empty", () => {
    expect(
      routeEmailAccount(
        {
          receivedFor: [],
          to: ["x@y.com"],
          cc: ["Soporte <soporte@acme.com>"]
        },
        accounts
      )
    ).toBe("soporte@acme.com");
  });

  it("ignores a to that is not ours when received_for names a mailbox that is not ours either", () => {
    expect(
      routeEmailAccount(
        { receivedFor: ["other@acme.com"], to: ["soporte@acme.com"], cc: [] },
        accounts
      )
    ).toBeNull();
  });

  it("returns null with no accounts", () => {
    expect(
      routeEmailAccount({ receivedFor: [], to: ["a@b.com"], cc: [] }, [])
    ).toBeNull();
  });
});

describe("classifyEmailParties", () => {
  const base = {
    to: ["ventas@acme.com"],
    cc: [] as string[],
    accountAddresses: ["ventas@acme.com"],
    teamDomains: ["acme.com"]
  };

  it("makes the sender the contact of an inbound mail", () => {
    expect(
      classifyEmailParties({ ...base, from: "Ana <ana@cliente.com>" })
    ).toEqual({
      direction: "Inbound",
      contactEmail: "ana@cliente.com",
      contactName: "Ana"
    });
  });

  it("makes the first outside recipient the contact of a copy the team sent elsewhere", () => {
    expect(
      classifyEmailParties({
        ...base,
        from: "Luis <luis@acme.com>",
        to: ["colega@acme.com", "Ana <ana@cliente.com>"],
        cc: ["otra@cliente.com"]
      })
    ).toEqual({
      direction: "Outbound",
      contactEmail: "ana@cliente.com",
      contactName: "Ana"
    });
  });

  it("treats a company account as the team even on a foreign domain", () => {
    expect(
      classifyEmailParties({
        ...base,
        teamDomains: [],
        accountAddresses: ["ventas@shop.io"],
        from: "ventas@shop.io",
        to: ["ana@cliente.com"]
      }).direction
    ).toBe("Outbound");
  });

  it("has no contact when the team wrote only to itself", () => {
    expect(
      classifyEmailParties({
        ...base,
        from: "luis@acme.com",
        to: ["colega@acme.com"]
      })
    ).toEqual({ direction: "Outbound", contactEmail: null, contactName: null });
  });
});

describe("threading", () => {
  it("looks for In-Reply-To first, then References from the newest", () => {
    expect(
      threadLookupIds({ inReplyTo: "<C@x>", references: ["a@x", "b@x", "c@x"] })
    ).toEqual(["c@x", "b@x", "a@x"]);
    expect(
      threadLookupIds({ inReplyTo: null, references: ["a@x", "b@x"] })
    ).toEqual(["b@x", "a@x"]);
    expect(threadLookupIds({ inReplyTo: null, references: [] })).toEqual([]);
  });

  const stored = [
    { messageId: "a@x", conversationId: "ic_old" },
    { messageId: "b@x", conversationId: "ic_new" }
  ];

  it("joins the conversation of the best ranked id", () => {
    expect(pickThreadConversation(["b@x", "a@x"], stored)).toBe("ic_new");
    expect(pickThreadConversation(["zzz@x", "a@x"], stored)).toBe("ic_old");
  });

  it("starts a new conversation when nothing stored matches, subject or not", () => {
    expect(pickThreadConversation(["zzz@x"], stored)).toBeNull();
    expect(pickThreadConversation([], stored)).toBeNull();
  });
});

describe("planInboundAttachments", () => {
  const listed = (o: Partial<ListedAttachment> = {}): ListedAttachment => ({
    id: "att_1",
    filename: "plan.pdf",
    contentType: "application/pdf",
    contentId: null,
    size: 1000,
    ...o
  });

  it("downloads a normal file", () => {
    expect(planInboundAttachments([listed()], null, false)).toEqual([
      {
        sourceId: "att_1",
        name: "plan.pdf",
        fileName: "plan.pdf",
        contentType: "application/pdf",
        size: 1000,
        contentId: null,
        download: true
      }
    ]);
  });

  it("downloads a file of exactly 25 MB and lists one byte over without a file", () => {
    const plan = planInboundAttachments(
      [
        listed({ id: "a", size: MAX_INBOUND_ATTACHMENT_BYTES }),
        listed({ id: "b", size: MAX_INBOUND_ATTACHMENT_BYTES + 1 })
      ],
      null,
      false
    );
    expect(plan.map((p) => p.download)).toEqual([true, false]);
  });

  it("lists everything of a noise mail without downloading", () => {
    expect(planInboundAttachments([listed()], null, true)[0]?.download).toBe(
      false
    );
  });

  it("keeps the Content-ID only when the HTML cites it", () => {
    const html = '<img src="cid:Logo123@x">';
    expect(
      planInboundAttachments(
        [listed({ contentId: "<logo123@x>" })],
        html,
        false
      )[0]?.contentId
    ).toBe("logo123@x");
    expect(
      planInboundAttachments(
        [listed({ contentId: "<other@x>" })],
        html,
        false
      )[0]?.contentId
    ).toBeNull();
    expect(citedContentId("<logo123@x>", null)).toBeNull();
  });

  it("gives two files with one name two storage names, and cleans unsafe ones", () => {
    const plan = planInboundAttachments(
      [
        listed({ id: "a", filename: "image.png" }),
        listed({ id: "b", filename: "image.png" }),
        listed({ id: "c", filename: "plano final/ñ 2.pdf" }),
        listed({ id: "d", filename: null })
      ],
      null,
      false
    );
    expect(plan.map((p) => p.fileName)).toEqual([
      "image.png",
      "image-2.png",
      "plano_final_2.pdf",
      "attachment"
    ]);
    expect(plan[3]?.name).toBe("attachment");
  });

  it("builds the storage path under the company, conversation and message", () => {
    expect(
      attachmentStoragePath({
        companyId: "c1",
        conversationId: "ic_1",
        messageId: "im_1",
        fileName: "plan.pdf"
      })
    ).toBe("c1/inbox/ic_1/im_1/plan.pdf");
  });

  it.each([
    [[20 * 1024 * 1024], true],
    [[20 * 1024 * 1024, 1], false],
    [[10 * 1024 * 1024, 10 * 1024 * 1024], true],
    [[], true]
  ])("outbound attachments %j fit in 20 MB = %s", (sizes, expected) => {
    expect(outboundAttachmentsFit(sizes)).toBe(expected);
  });
});

describe("reply composition", () => {
  it("has no threading headers without a prior Message-ID", () => {
    expect(buildThreadHeaders([])).toEqual({});
    expect(
      buildThreadHeaders([{ messageId: null, referenceIds: ["a@x"] }])
    ).toEqual({});
  });

  it("replies to the last message with an id and chains its references plus itself", () => {
    expect(
      buildThreadHeaders([
        { messageId: "a@x", referenceIds: [] },
        { messageId: "b@x", referenceIds: ["a@x"] },
        { messageId: null, referenceIds: [] }
      ])
    ).toEqual({ "In-Reply-To": "<b@x>", References: "<a@x> <b@x>" });
  });

  it("does not repeat an id that is already in the chain", () => {
    expect(
      buildThreadHeaders([{ messageId: "b@x", referenceIds: ["a@x", "b@x"] }])
        .References
    ).toBe("<a@x> <b@x>");
  });

  it("keeps the last 20 references", () => {
    const referenceIds = Array.from({ length: 25 }, (_, i) => `m${i + 1}@x`);
    const headers = buildThreadHeaders([{ messageId: "last@x", referenceIds }]);
    const ids = headers.References?.split(" ") ?? [];
    expect(ids).toHaveLength(20);
    expect(ids[0]).toBe("<m7@x>");
    expect(ids[19]).toBe("<last@x>");
  });

  it.each([
    ["Quote", null, "Re: Quote"],
    ["RE: Quote", null, "RE: Quote"],
    [null, "Quote", "Re: Quote"],
    [null, null, "Re: (no subject)"],
    ["  ", "Quote", "Re: (no subject)"]
  ])(
    "subject %j with the conversation's %j is %j",
    (subject, conversation, expected) => {
      expect(replySubject(subject, conversation)).toBe(expected);
    }
  );

  it("appends the signature as a foot after two line breaks and a dash line", () => {
    expect(appendSignature("Hello", "Ana\nAcme")).toBe(
      "Hello\n\n--\nAna\nAcme"
    );
    expect(appendSignature("Hello", null)).toBe("Hello");
    expect(appendSignatureHtml("<p>Hello</p>", "Ana <a>\nAcme")).toBe(
      "<p>Hello</p><p>--<br>Ana &lt;a&gt;<br>Acme</p>"
    );
  });

  it("caps the signature at 500 characters and drops an empty one", () => {
    expect(cleanSignature("x".repeat(600))).toBe("x".repeat(500));
    expect(cleanSignature("  \n ")).toBeNull();
    expect(cleanSignature(null)).toBeNull();
  });

  it("turns paragraphs and line breaks into HTML and escapes markup", () => {
    expect(textToHtml("a <b>\nc\n\nd & e")).toBe(
      "<p>a &lt;b&gt;<br>c</p><p>d &amp; e</p>"
    );
  });

  it("reads an HTML-only reply as text", () => {
    expect(htmlToText("<p>Hello &amp; welcome<br>Ana</p><p>&lt;3</p>")).toBe(
      "Hello & welcome\nAna\n\n<3"
    );
  });

  it("quotes the company name in From and strips what could break the header", () => {
    expect(formatFromAddress("Acme, Inc.", "ventas@acme.com")).toBe(
      '"Acme, Inc." <ventas@acme.com>'
    );
    expect(formatFromAddress('Ac"me\r\nBcc: x', "v@acme.com")).toBe(
      '"Ac\\"me Bcc: x" <v@acme.com>'
    );
    expect(formatFromAddress(null, "v@acme.com")).toBe("v@acme.com");
  });

  it("always copies the account in Bcc, once", () => {
    expect(
      recipientLists({
        to: ["Ana <ana@c.com>", "ana@c.com"],
        cc: ["b@c.com"],
        bcc: ["Ventas@acme.com", "boss@acme.com"],
        accountAddress: "ventas@acme.com"
      })
    ).toEqual({
      to: ["ana@c.com"],
      cc: ["b@c.com"],
      bcc: ["ventas@acme.com", "boss@acme.com"]
    });
  });
});

describe("sending", () => {
  it.each([
    [{ status: 400, metaCode: null }, "permanent"],
    [{ status: 401, metaCode: null }, "permanent"],
    [{ status: 403, metaCode: null }, "permanent"],
    [{ status: 422, metaCode: null }, "permanent"],
    [{ status: 408, metaCode: null }, "retry"],
    [{ status: 409, metaCode: null }, "retry"],
    [{ status: 429, metaCode: null }, "retry"],
    [{ status: 500, metaCode: null }, "retry"],
    [{ status: 503, metaCode: null }, "retry"],
    [{ status: null, metaCode: null }, "retry"],
    [{ status: 400, metaCode: 131047 }, "window-closed"],
    [{ status: 400, metaCode: 131051 }, "permanent"]
  ] as const)("classifies %j as %s", (failure, expected) => {
    expect(classifySendFailure(failure)).toBe(expected);
  });

  it("keeps the token for the first send and suffixes the rest", () => {
    expect(sendIdempotencyKey("tok", 0)).toBe("tok");
    expect(sendIdempotencyKey("tok", 2)).toBe("tok:2");
  });
});

describe("the WhatsApp 24 h window", () => {
  const now = "2026-12-02T12:00:00Z";

  it.each([
    ["2026-12-01T12:00:01Z", true],
    ["2026-12-01T12:00:00Z", false],
    ["2026-12-01T11:59:59Z", false],
    ["2026-12-02T11:59:00Z", true],
    [null, false]
  ])(
    "a customer message at %s leaves the window open = %s",
    (lastInboundAt, expected) => {
      expect(isWhatsappWindowOpen(lastInboundAt, now)).toBe(expected);
    }
  );

  it.each([
    ["image/jpeg", "image"],
    ["video/mp4", "video"],
    ["audio/ogg", "audio"],
    ["application/pdf", "document"],
    [null, "document"]
  ])("sends %s as %s", (contentType, expected) => {
    expect(whatsappMediaKind(contentType)).toBe(expected);
  });

  const plan = (o: Partial<Parameters<typeof planWhatsappSends>[0]> = {}) =>
    planWhatsappSends({
      body: "Hello",
      attachmentTypes: [],
      template: null,
      windowOpen: true,
      ...o
    });

  it("sends the text inside the window", () => {
    expect(plan()).toEqual({ sends: [{ type: "text", text: "Hello" }] });
  });

  it("sends buttons in place of the text, only inside the window", () => {
    const interactive = { type: "button" };
    expect(plan({ interactive })).toEqual({
      sends: [{ type: "interactive", interactive }]
    });
    expect(plan({ interactive, windowOpen: false })).toEqual({
      error: WINDOW_CLOSED_MESSAGE
    });
  });

  it("refuses an empty reply", () => {
    expect(plan({ body: "  " })).toEqual({ error: "The reply is empty." });
  });

  it("refuses a free reply outside the window", () => {
    expect(plan({ windowOpen: false })).toEqual({
      error: WINDOW_CLOSED_MESSAGE
    });
  });

  it("sends only the template outside the window, even with files", () => {
    expect(
      plan({
        windowOpen: false,
        attachmentTypes: ["image/png"],
        template: { name: "follow_up", language: "es_MX" }
      })
    ).toEqual({
      sends: [{ type: "template", name: "follow_up", language: "es_MX" }]
    });
  });

  it("puts the text as the caption of the first file and sends the rest bare", () => {
    expect(plan({ attachmentTypes: ["image/png", "application/pdf"] })).toEqual(
      {
        sends: [
          { type: "media", kind: "image", attachment: 0, caption: "Hello" },
          { type: "media", kind: "document", attachment: 1, caption: null }
        ]
      }
    );
  });

  it("sends the text before an audio, which has no caption", () => {
    expect(plan({ attachmentTypes: ["audio/ogg"] })).toEqual({
      sends: [
        { type: "text", text: "Hello" },
        { type: "media", kind: "audio", attachment: 0, caption: null }
      ]
    });
  });

  it("sends a file with no text", () => {
    expect(plan({ body: null, attachmentTypes: ["application/pdf"] })).toEqual({
      sends: [{ type: "media", kind: "document", attachment: 0, caption: null }]
    });
  });
});

describe("whatsappStatusUpdate", () => {
  it.each(["sent", "delivered", "read"])(
    "%s marks a Sending row Sent",
    (status) => {
      expect(
        whatsappStatusUpdate({ status, errorCode: null, errorText: null })
      ).toEqual({
        deliveryStatus: "Sent",
        error: null,
        from: ["Sending"]
      });
    }
  );

  it("marks a Sending or Sent row Failed with Meta's reason", () => {
    expect(
      whatsappStatusUpdate({
        status: "failed",
        errorCode: 131026,
        errorText: "Message undeliverable"
      })
    ).toEqual({
      deliveryStatus: "Failed",
      error: "131026 Message undeliverable",
      from: ["Sending", "Sent"]
    });
  });

  it("explains the closed window when Meta fails a message with 131047", () => {
    expect(
      whatsappStatusUpdate({
        status: "failed",
        errorCode: 131047,
        errorText: "Re-engagement"
      })
    ).toMatchObject({ deliveryStatus: "Failed", error: WINDOW_CLOSED_MESSAGE });
  });

  it("gives a reason even when Meta sends none", () => {
    expect(
      whatsappStatusUpdate({
        status: "failed",
        errorCode: null,
        errorText: null
      })
    ).toMatchObject({ error: "WhatsApp could not deliver the message" });
  });

  it.each(["deleted", "warning", ""])("ignores the status %j", (status) => {
    expect(
      whatsappStatusUpdate({ status, errorCode: null, errorText: null })
    ).toBeNull();
  });
});
