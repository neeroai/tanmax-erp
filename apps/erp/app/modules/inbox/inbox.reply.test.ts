// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  attachmentsFit,
  buildTimeline,
  formatFileSize,
  checkReply,
  isWhatsappWindowOpen,
  MAX_REPLY_ATTACHMENT_BYTES,
  replyRecipients,
  replyWindow,
  replySubjectFor,
  secondsUntil,
  storageFileName,
  uniqueAddresses,
  whatsappWindowClosesAt
} from "./inbox.utils";

const NOW = "2026-12-01T15:00:00+00:00";

describe("WhatsApp window", () => {
  it("closes 24 hours after the last inbound message", () => {
    expect(whatsappWindowClosesAt("2026-12-01T10:00:00+00:00")).toBe(
      "2026-12-02T10:00:00.000Z"
    );
    expect(whatsappWindowClosesAt(null)).toBeNull();
  });

  it("is open inside 24 hours and closed at and after the edge", () => {
    expect(isWhatsappWindowOpen("2026-11-30T15:00:01+00:00", NOW)).toBe(true);
    expect(isWhatsappWindowOpen("2026-11-30T15:00:00+00:00", NOW)).toBe(false);
    expect(isWhatsappWindowOpen(null, NOW)).toBe(false);
  });
});

describe("what may still be sent", () => {
  it.each([
    ["Email", null, "open"],
    ["WhatsApp", "2026-11-30T15:00:01+00:00", "open"],
    ["WhatsApp", "2026-11-30T15:00:00+00:00", "template"],
    ["WhatsApp", null, "template"],
    ["Instagram", "2026-11-30T15:00:01+00:00", "open"],
    ["Instagram", "2026-11-30T15:00:00+00:00", "person"],
    ["Messenger", "2026-11-24T15:00:01+00:00", "person"],
    ["Messenger", "2026-11-24T15:00:00+00:00", "closed"],
    ["Messenger", null, "closed"]
  ] as const)("%s after %s is %s", (channel, last, expected) => {
    expect(replyWindow(channel, last, NOW)).toBe(expected);
  });

  it("refuses an Instagram reply past day 7, a template included", () => {
    const reply = {
      channel: "Instagram" as const,
      variant: "send" as const,
      body: "Hola",
      to: [],
      hasTemplate: true,
      fileSizes: []
    };
    expect(checkReply({ ...reply, windowOpen: true })).toBeNull();
    expect(checkReply({ ...reply, windowOpen: false })?.field).toBe("body");
    expect(checkReply({ ...reply, body: " ", windowOpen: true })?.field).toBe(
      "body"
    );
    expect(
      checkReply({ ...reply, body: "", fileSizes: [5], windowOpen: true })
    ).toBeNull();
  });
});

describe("attachments", () => {
  it("fit up to 20 MB together and not a byte more", () => {
    expect(attachmentsFit([MAX_REPLY_ATTACHMENT_BYTES])).toBe(true);
    expect(attachmentsFit([MAX_REPLY_ATTACHMENT_BYTES, 1])).toBe(false);
    expect(attachmentsFit([])).toBe(true);
  });

  it("get a storage-safe name", () => {
    expect(storageFileName("Cotización final (1).pdf")).toBe(
      "Cotizaci_n_final_1_.pdf"
    );
    expect(storageFileName("///")).toBe("_");
    expect(storageFileName("")).toBe("attachment");
  });
});

describe("uniqueAddresses", () => {
  it("drops repeats and the dropped, ignoring case", () => {
    expect(
      uniqueAddresses(["A@x.com", "a@x.com ", "b@x.com", ""], ["B@X.com"])
    ).toEqual(["A@x.com"]);
  });
});

describe("replyRecipients", () => {
  const own = ["ventas@tanmax.mx"];
  const inbound = {
    direction: "Inbound" as const,
    fromAddress: "ana@cliente.mx",
    toAddresses: ["ventas@tanmax.mx", "luis@cliente.mx"],
    ccAddresses: ["Eva@cliente.mx"]
  };
  const outbound = {
    direction: "Outbound" as const,
    fromAddress: "ventas@tanmax.mx",
    toAddresses: ["ana@cliente.mx"],
    ccAddresses: [],
    deliveryStatus: "Sent"
  };

  it("replies to the sender only", () => {
    expect(
      replyRecipients({
        mode: "reply",
        messages: [inbound],
        ownAddresses: own
      })
    ).toEqual({ to: ["ana@cliente.mx"], cc: [] });
  });

  it("reply all adds the others but never our own address or the sender", () => {
    expect(
      replyRecipients({
        mode: "replyAll",
        messages: [inbound, outbound],
        ownAddresses: own
      })
    ).toEqual({
      to: ["ana@cliente.mx"],
      cc: ["luis@cliente.mx", "Eva@cliente.mx"]
    });
  });

  it("answers our own last message to its recipients when nothing came in", () => {
    expect(
      replyRecipients({
        mode: "reply",
        messages: [outbound],
        ownAddresses: own
      })
    ).toEqual({ to: ["ana@cliente.mx"], cc: [] });
  });

  it("ignores a cancelled reply and falls back to the contact", () => {
    expect(
      replyRecipients({
        mode: "reply",
        messages: [{ ...outbound, deliveryStatus: "Cancelled" }],
        ownAddresses: own,
        contactEmail: "ana@cliente.mx"
      })
    ).toEqual({ to: ["ana@cliente.mx"], cc: [] });
  });

  it("starts a forward empty", () => {
    expect(
      replyRecipients({
        mode: "forward",
        messages: [inbound],
        ownAddresses: own
      })
    ).toEqual({ to: [], cc: [] });
  });
});

describe("replySubjectFor", () => {
  it("prefixes once", () => {
    expect(replySubjectFor("reply", "Pedido 12")).toBe("Re: Pedido 12");
    expect(replySubjectFor("replyAll", "RE: Pedido 12")).toBe("RE: Pedido 12");
    expect(replySubjectFor("forward", "Pedido 12")).toBe("Fwd: Pedido 12");
    expect(replySubjectFor("forward", "Fwd: Pedido 12")).toBe("Fwd: Pedido 12");
    expect(replySubjectFor("reply", null)).toBe("Re: (no subject)");
  });
});

describe("checkReply", () => {
  const base = {
    channel: "Email" as const,
    variant: "send" as const,
    body: "Hola",
    to: ["ana@cliente.mx"],
    hasTemplate: false,
    windowOpen: true,
    fileSizes: [] as number[]
  };

  it("lets a complete email go", () => {
    expect(checkReply(base)).toBeNull();
  });

  it("asks for a recipient and a body", () => {
    expect(checkReply({ ...base, to: [] })?.field).toBe("to");
    expect(checkReply({ ...base, body: "  " })?.field).toBe("body");
  });

  it("refuses an internal ticket", () => {
    expect(checkReply({ ...base, channel: "Internal" })?.field).toBe("body");
  });

  it("refuses free text on WhatsApp once the window is closed", () => {
    const closed = { ...base, channel: "WhatsApp" as const, windowOpen: false };
    expect(checkReply(closed)?.field).toBe("template");
    expect(checkReply({ ...closed, hasTemplate: true })).toBeNull();
  });

  it("lets WhatsApp send media with no text inside the window", () => {
    const wa = { ...base, channel: "WhatsApp" as const, to: [], body: "" };
    expect(checkReply(wa)?.field).toBe("body");
    expect(checkReply({ ...wa, fileSizes: [10] })).toBeNull();
  });

  it("needs a 3 to 500 character note to propose closing", () => {
    const propose = { ...base, variant: "proposeClose" as const };
    expect(checkReply(propose)?.field).toBe("proposeNote");
    expect(checkReply({ ...propose, proposeNote: "ab" })?.field).toBe(
      "proposeNote"
    );
    expect(checkReply({ ...propose, proposeNote: "Se entregó" })).toBeNull();
    expect(
      checkReply({ ...propose, proposeNote: "x".repeat(501) })?.field
    ).toBe("proposeNote");
  });

  it("refuses attachments over 20 MB", () => {
    expect(
      checkReply({ ...base, fileSizes: [MAX_REPLY_ATTACHMENT_BYTES + 1] })
        ?.field
    ).toBe("files");
  });

  it("refuses PDFs and unknown types on Instagram, allows media, and allows PDFs on Messenger, WhatsApp and Email", () => {
    const ig = {
      ...base,
      channel: "Instagram" as const,
      to: [],
      fileSizes: [100]
    };
    expect(checkReply({ ...ig, fileTypes: ["application/pdf"] })?.field).toBe(
      "files"
    );
    expect(checkReply({ ...ig, fileTypes: [null] })?.field).toBe("files");
    expect(checkReply({ ...ig, fileTypes: ["image/jpeg"] })).toBeNull();
    expect(checkReply({ ...ig, fileTypes: ["audio/mpeg"] })).toBeNull();
    expect(checkReply({ ...ig, fileTypes: ["video/mp4"] })).toBeNull();

    for (const channel of ["Messenger", "WhatsApp", "Email"] as const) {
      expect(
        checkReply({
          ...base,
          channel,
          fileSizes: [100],
          fileTypes: ["application/pdf"]
        })
      ).toBeNull();
    }
  });
});

describe("buildTimeline", () => {
  it("orders by time, then message, note, event, then id", () => {
    const timeline = buildTimeline(
      [
        { id: "m2", receivedAt: "2026-12-01T10:00:00+00:00" },
        { id: "m1", receivedAt: "2026-12-01T09:00:00+00:00" }
      ],
      [{ id: "n1", createdAt: "2026-12-01T10:00:00+00:00" }],
      [
        { id: "e2", createdAt: "2026-12-01T10:00:00+00:00" },
        { id: "e1", createdAt: "2026-12-01T09:30:00+00:00" }
      ]
    );
    expect(timeline.map((t) => t.id)).toEqual(["m1", "e1", "m2", "n1", "e2"]);
  });

  it("compares instants, not strings, across offsets", () => {
    const timeline = buildTimeline(
      [{ id: "a", receivedAt: "2026-12-01T10:00:00+02:00" }],
      [{ id: "b", createdAt: "2026-12-01T09:00:00+00:00" }],
      []
    );
    expect(timeline.map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("formatFileSize", () => {
  it("reads KB under a megabyte and cuts to a tenth above", () => {
    expect(formatFileSize(null)).toBe("");
    expect(formatFileSize(10)).toBe("1 KB");
    expect(formatFileSize(999_999)).toBe("999 KB");
    expect(formatFileSize(1_450_000)).toBe("1.4 MB");
    expect(formatFileSize(20_000_000)).toBe("20.0 MB");
  });
});

describe("secondsUntil", () => {
  it("counts up and stops at zero", () => {
    const now = "2026-12-01T15:00:00+00:00";
    expect(secondsUntil("2026-12-01T15:00:08+00:00", now)).toBe(8);
    expect(secondsUntil("2026-12-01T15:00:00.200+00:00", now)).toBe(1);
    expect(secondsUntil("2026-12-01T15:00:00+00:00", now)).toBe(0);
    expect(secondsUntil("2026-12-01T14:59:00+00:00", now)).toBe(0);
  });
});
