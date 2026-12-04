// SPDX-License-Identifier: AGPL-3.0-only
// Carbon (github.com/crbnos/carbon). Modified or adapted versions of this file,
// including ports, remain AGPLv3; serving them over a network requires releasing their source.

import { describe, expect, it } from "vitest";
import {
  isStagedInboxPath,
  needsStaging,
  parseStagedFiles,
  recipientSummary,
  replyInputOf,
  STAGING_THRESHOLD_BYTES,
  threadAddresses
} from "./inbox.utils";

describe("replyInputOf", () => {
  it("passes the editor document so the email keeps its formatting", () => {
    const doc = JSON.stringify({ type: "doc", content: [] });
    const input = replyInputOf(
      {
        mode: "reply",
        variant: "send",
        to: ["a@x.com"],
        subject: "Re: hi",
        body: "hi",
        bodyDoc: doc,
        attachmentIds: ["ia1"]
      },
      "ic1",
      []
    );
    expect(input.bodyDoc).toBe(doc);
    expect(input.conversationId).toBe("ic1");
    expect(input.to).toEqual(["a@x.com"]);
    expect(input.cc).toEqual([]);
    expect(input.body).toBe("hi");
    expect(input.attachmentIds).toEqual(["ia1"]);
  });

  it("builds the template only when both parts are there", () => {
    const base = { mode: "reply", variant: "send" } as const;
    expect(
      replyInputOf({ ...base, templateName: "hello" }, "ic1", []).template
    ).toBeUndefined();
    expect(
      replyInputOf(
        { ...base, templateName: "hello", templateLanguage: "es_MX" },
        "ic1",
        []
      ).template
    ).toEqual({ name: "hello", language: "es_MX" });
  });
});

describe("threadAddresses", () => {
  const msg = (
    fromAddress: string | null,
    toAddresses: string[],
    ccAddresses: string[] = []
  ) => ({ fromAddress, toAddresses, ccAddresses });

  it("lists every address once, case-insensitive, without our own", () => {
    expect(
      threadAddresses(
        [
          msg("Ana@c.mx", ["ventas@t.mx", "luis@c.mx"], ["eva@c.mx"]),
          msg("ventas@t.mx", ["ana@c.mx"], ["EVA@c.mx"])
        ],
        "contacto@c.mx",
        ["Ventas@t.mx"]
      ).sort()
    ).toEqual(["Ana@c.mx", "contacto@c.mx", "eva@c.mx", "luis@c.mx"].sort());
  });

  it("copes with no messages and no contact", () => {
    expect(threadAddresses([], null, [])).toEqual([]);
    expect(threadAddresses([msg(null, [])], undefined, [])).toEqual([]);
  });
});

describe("recipientSummary", () => {
  it("shows the first two and counts the rest", () => {
    expect(recipientSummary(["a@x.com", "b@y.com", "c@z.com"])).toEqual({
      shown: ["a@x.com", "b@y.com"],
      more: 1
    });
    expect(recipientSummary(["a@x.com"])).toEqual({
      shown: ["a@x.com"],
      more: 0
    });
    expect(recipientSummary([])).toEqual({ shown: [], more: 0 });
  });
});

describe("staged files", () => {
  const company = "co_1";
  it("accepts only the shape the upload route mints, for the same company", () => {
    expect(isStagedInboxPath("co_1/inbox/AbC_-123/report.pdf", company)).toBe(
      true
    );
    expect(isStagedInboxPath("co_2/inbox/abc/report.pdf", company)).toBe(false);
    expect(isStagedInboxPath("co_1/inbox/../report.pdf", company)).toBe(false);
    expect(isStagedInboxPath("co_1/inbox/abc/..", company)).toBe(false);
    expect(isStagedInboxPath("co_1/inbox/abc/a/b.pdf", company)).toBe(false);
    expect(isStagedInboxPath("co_1/backups/abc/a.pdf", company)).toBe(false);
    expect(isStagedInboxPath("co_1/inbox/abc/a b.pdf", company)).toBe(false);
    expect(isStagedInboxPath("co_1/inbox/abc/", company)).toBe(false);
    expect(isStagedInboxPath("co_1x/inbox/abc/a.pdf", "co_1")).toBe(false);
  });

  it("parses the JSON of the form and refuses anything else", () => {
    const ok = JSON.stringify([
      {
        path: "co_1/inbox/a/b.pdf",
        name: "b.pdf",
        contentType: "application/pdf"
      }
    ]);
    expect(parseStagedFiles(ok)).toEqual([
      {
        path: "co_1/inbox/a/b.pdf",
        name: "b.pdf",
        contentType: "application/pdf"
      }
    ]);
    expect(parseStagedFiles(undefined)).toEqual([]);
    expect(parseStagedFiles("")).toEqual([]);
    expect(parseStagedFiles("{")).toBeNull();
    expect(parseStagedFiles('{"path":"x"}')).toBeNull();
    expect(parseStagedFiles('[{"path":1,"name":"a"}]')).toBeNull();
  });
});

describe("needsStaging", () => {
  it("is true only over 4 MB together", () => {
    expect(needsStaging([STAGING_THRESHOLD_BYTES])).toBe(false);
    expect(needsStaging([STAGING_THRESHOLD_BYTES, 1])).toBe(true);
    expect(needsStaging([])).toBe(false);
  });
});
